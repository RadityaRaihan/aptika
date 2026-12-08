const assert = require('node:assert/strict');
const test = require('node:test');
const {
    rememberBotGeneratedMessage,
    isConnectedAccountGroupCommand,
} = require('./waCommandOrigin');

function makeMessage({ id, text, fromMe = true, jid = 'group@g.us' }) {
    return {
        key: { id, fromMe, remoteJid: jid },
        message: { conversation: text },
    };
}

test('connected account in a group is treated as a command only with the /aptika keyword', () => {
    for (const [name, text] of [
        ['natural', '/aptika tambah agenda rapat besok jam 9'],
        ['list', '/aptika /jadwal list'],
        ['confirm', '/aptika /ya'],
        ['mode', '/aptika /bot on'],
        ['menu', '/aptika'],
    ]) {
        assert.equal(
            isConnectedAccountGroupCommand(makeMessage({ id: `owner-${name}-${Date.now()}`, text })),
            true,
            text
        );
    }
});

test('ignores self messages without /aptika, direct-chat messages, and bot-generated echoes', () => {
    for (const text of ['halo grup', '/jadwal list', 'YA', '/tambahagenda 09.00 Rapat', '/aptikabot menu']) {
        assert.equal(
            isConnectedAccountGroupCommand(makeMessage({ id: `owner-plain-${text}-${Date.now()}`, text })),
            false,
            text
        );
    }

    const directMessage = makeMessage({
        id: `owner-direct-${Date.now()}`,
        text: '/aptika jadwal hari ini',
        jid: '628123456789@s.whatsapp.net',
    });
    assert.equal(isConnectedAccountGroupCommand(directMessage), false);

    const botEcho = makeMessage({ id: `bot-echo-${Date.now()}`, text: '/aptika jadwal hari ini' });
    rememberBotGeneratedMessage(botEcho);
    assert.equal(isConnectedAccountGroupCommand(botEcho), false);
});

test('does not process the same connected-account command twice', () => {
    const message = makeMessage({ id: `owner-duplicate-${Date.now()}`, text: '/aptika jadwal hari ini' });
    assert.equal(isConnectedAccountGroupCommand(message), true);
    assert.equal(isConnectedAccountGroupCommand(message), false);
});
