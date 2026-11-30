const assert = require('node:assert/strict');
const test = require('node:test');
const { handleIncomingMessage } = require('./waHandler');
const { shouldRateLimitCommand } = require('./commandRateLimiter');
const { isDeleteConfirmationReply } = require('./scheduleService');

async function getReply(text) {
    let reply = '';
    await handleIncomingMessage(
        {
            key: { remoteJid: 'test@s.whatsapp.net' },
            pushName: 'Rani',
            message: { conversation: text },
        },
        async (_jid, text) => {
            reply = text;
        }
    );
    return reply;
}

test('greetings get a short, casual reply without a long feature menu', async () => {
    for (const greeting of ['hai', 'Hai!', 'halo', 'hai kak']) {
        const reply = await getReply(greeting);

        assert.match(reply, /(?:Hai juga|Halo|Hai), \*Rani\*!/);
        assert.match(reply, /bantu/i);
        assert.ok(reply.length < 100);
        assert.doesNotMatch(reply, /hasil pentest|jadwal kegiatan|daftar aset/i);
    }
});

test('menu command still includes WhatsApp schedule commands', async () => {
    const reply = await getReply('menu');

    assert.match(reply, /!jadwal list/);
    assert.match(reply, /\/tambahagenda/);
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
