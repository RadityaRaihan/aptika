const assert = require('node:assert/strict');
const test = require('node:test');
const { checkGroupAutoReplyTrigger, handleIncomingMessage } = require('./waHandler');
const { shouldRateLimitCommand } = require('./commandRateLimiter');
const scheduleService = require('./scheduleService');
const { buildScheduleCommandHelpText, isDeleteConfirmationReply } = scheduleService;

async function getReply(text, {
    remoteJid = 'test@s.whatsapp.net',
    key = {},
    message = {},
    connectedAccountCommand = false,
} = {}) {
    let reply = '';
    await handleIncomingMessage(
        {
            key: { remoteJid, ...key },
            connectedAccountCommand,
            pushName: 'Rani',
            message: { conversation: text, ...message },
        },
        async (_jid, text) => {
            reply = text;
        }
    );
    return reply;
}

test('unwrapped WhatsApp greetings and commands are ignored', async () => {
    for (const greeting of ['hai', 'Hai!', 'halo', 'hai kak']) {
        const reply = await getReply(greeting);
        assert.equal(reply, '');
    }

    assert.equal(await getReply('/jadwal list'), '');
    assert.equal(await getReply('/bot off', { remoteJid: 'test-group@g.us' }), '');
});

test('wrapped menu keeps command keywords slash-prefixed', async () => {
    const reply = await getReply('/aptikabot');

    assert.match(reply, /\/jadwal list/);
    assert.match(reply, /\/jadwal tambah/);
    assert.match(reply, /\/tambahagenda/);
    assert.match(reply, /\/aptikabot \[pertanyaan atau perintah\]/);
    assert.match(reply, /\/bot on/);
    assert.doesNotMatch(reply, /!jadwal|!bot/);
});

test('wrapper is case-insensitive, token-bounded, and preserves inner slash commands', async () => {
    const reply = await getReply('/ApTiKaBoT /help');

    assert.match(reply, /\/aptikabot \[pertanyaan atau perintah\]/);
    assert.match(reply, /\/jadwal list/);
    assert.equal(await getReply('/aptikabotmenu'), '');
});

test('wrapped /jadwal command is passed to the schedule handler unchanged', async () => {
    const originalIsScheduleManagementCommand = scheduleService.isScheduleManagementCommand;
    const originalHandleScheduleManagementCommand = scheduleService.handleScheduleManagementCommand;
    let handledText = '';

    scheduleService.isScheduleManagementCommand = (text, senderKey) =>
        text === '/jadwal list' || originalIsScheduleManagementCommand(text, senderKey);
    scheduleService.handleScheduleManagementCommand = async (_msg, text) => {
        handledText = text;
        return 'handled';
    };

    try {
        assert.equal(
            await getReply('/aptikabot /jadwal list', { remoteJid: 'schedule-command@s.whatsapp.net' }),
            'handled'
        );
        assert.equal(handledText, '/jadwal list');
    } finally {
        scheduleService.isScheduleManagementCommand = originalIsScheduleManagementCommand;
        scheduleService.handleScheduleManagementCommand = originalHandleScheduleManagementCommand;
    }

    const help = buildScheduleCommandHelpText();
    assert.match(help, /\/jadwal list/);
    assert.doesNotMatch(help, /!jadwal/);
});

test('wrapped natural language works in groups while mentions and quotes require the wrapper', async () => {
    const wrapped = checkGroupAutoReplyTrigger(
        { key: { remoteJid: 'test-group@g.us' }, message: {} },
        '/aptikabot info magang'
    );

    assert.equal(wrapped.shouldReply, true);
    assert.equal(wrapped.cleanedText, '/aptikabot info magang');
    assert.equal(
        checkGroupAutoReplyTrigger(
            { key: { remoteJid: 'test-group@g.us' }, message: {} },
            '@aptika info magang'
        ).shouldReply,
        false
    );
    for (const contextInfo of [
        { mentionedJid: ['bot@s.whatsapp.net'] },
        { participant: 'bot@aptika' },
    ]) {
        assert.equal(
            await getReply('halo', {
                remoteJid: 'test-group@g.us',
                message: { extendedTextMessage: { text: 'halo', contextInfo } },
            }),
            ''
        );
    }
    assert.match(await getReply('/aptikabot halo', { remoteJid: 'test-group@g.us' }), /bantu/i);
});

test('connected-account commands still require the wrapper and can use it', async () => {
    const message = { fromMe: true };

    assert.equal(
        await getReply('/help', {
            remoteJid: 'connected-account@s.whatsapp.net',
            key: message,
            connectedAccountCommand: true,
        }),
        ''
    );
    assert.match(
        await getReply('/aptikabot /help', {
            remoteJid: 'connected-account@s.whatsapp.net',
            key: message,
            connectedAccountCommand: true,
        }),
        /\/jadwal list/
    );
});

test('group bot mode control requires the wrapper and still checks admin authorization', async () => {
    const originalVerifySenderAuthorization = scheduleService.verifySenderAuthorization;
    let authorizationChecks = 0;
    scheduleService.verifySenderAuthorization = async () => {
        authorizationChecks += 1;
        return { authorized: false, error: 'admin required' };
    };

    try {
        assert.equal(
            await getReply('/bot off', { remoteJid: 'mode-control@g.us' }),
            ''
        );
        assert.equal(authorizationChecks, 0);

        assert.equal(
            await getReply('/aptikabot /bot off', { remoteJid: 'mode-control@g.us' }),
            'admin required'
        );
        assert.equal(authorizationChecks, 1);
    } finally {
        scheduleService.verifySenderAuthorization = originalVerifySenderAuthorization;
    }
});

test('web-chat simulation remains usable without the WhatsApp wrapper', async () => {
    const reply = await getReply('menu', { remoteJid: 'web-dashboard@aptika' });
    assert.match(reply, /\/jadwal list/);
});

test('delete confirmation replies bypass the command cooldown only when pending', () => {
    assert.equal(isDeleteConfirmationReply('YA'), true);
    assert.equal(isDeleteConfirmationReply('BATAL'), true);
    assert.equal(isDeleteConfirmationReply('mungkin'), false);

    assert.equal(shouldRateLimitCommand('YA', true, true), false);
    assert.equal(shouldRateLimitCommand('BATAL', true, true), false);
    assert.equal(shouldRateLimitCommand('!jadwal hapus 12', true, false), true);
    assert.equal(shouldRateLimitCommand('YA', false, false), false);
});
