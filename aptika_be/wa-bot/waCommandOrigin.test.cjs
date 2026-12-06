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

test('allows all schedule CRUD and group-mode commands sent by the connected account in a group', () => {
    assert.equal(isConnectedAccountGroupCommand(makeMessage({
        id: `owner-add-${Date.now()}`,
        text: '!jadwal tambah Rapat | besok | 09:00 | 10:00 | RR',
    })), true);
    assert.equal(isConnectedAccountGroupCommand(makeMessage({
        id: `owner-quick-${Date.now()}`,
        text: '/tambahagenda 09.00 | Rapat | RR',
    })), true);
    for (const [command, text] of [
        ['list', '!jadwal list'],
        ['update', '!jadwal ubah 12 | lokasi=RR'],
        ['delete', '!jadwal hapus 12'],
        ['unified assistant command', '/aptikabot info magang'],
        ['confirm', 'YA'],
        ['cancel', 'BATAL'],
    ]) {
        assert.equal(isConnectedAccountGroupCommand(makeMessage({
            id: `owner-${command}-${Date.now()}`,
            text,
        })), true);
    }
    assert.equal(isConnectedAccountGroupCommand(makeMessage({
        id: `owner-mode-${Date.now()}`,
        text: '!bot on',
    })), true);
});

test('ignores regular self messages, direct-chat commands, and bot-generated echoes', () => {
    const regularMessage = makeMessage({ id: `owner-chat-${Date.now()}`, text: 'halo grup' });
    assert.equal(isConnectedAccountGroupCommand(regularMessage), false);

    const directMessage = makeMessage({
        id: `owner-direct-${Date.now()}`,
        text: '/tambahagenda 09.00 | Rapat | RR',
        jid: '628123456789@s.whatsapp.net',
    });
    assert.equal(isConnectedAccountGroupCommand(directMessage), false);

    const botEcho = makeMessage({
        id: `bot-echo-${Date.now()}`,
        text: '/tambahagenda 09.00 | Rapat | RR',
    });
    rememberBotGeneratedMessage(botEcho);
    assert.equal(isConnectedAccountGroupCommand(botEcho), false);
});

test('does not process the same connected-account command twice', () => {
    const message = makeMessage({
        id: `owner-duplicate-${Date.now()}`,
        text: '/tambahagenda 09.00 | Rapat | RR',
    });
    assert.equal(isConnectedAccountGroupCommand(message), true);
    assert.equal(isConnectedAccountGroupCommand(message), false);
});
