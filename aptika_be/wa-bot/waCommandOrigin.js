const botGeneratedMessageIds = new Set();
const processedConnectedAccountCommandIds = new Set();
const MAX_TRACKED_IDS = 1000;

function rememberMessageId(set, id) {
    if (!id) return;
    set.add(String(id));
    if (set.size > MAX_TRACKED_IDS) {
        set.delete(set.values().next().value);
    }
}

function rememberBotGeneratedMessage(message) {
    rememberMessageId(botGeneratedMessageIds, message?.key?.id);
}

function extractText(msg) {
    return (
        msg?.message?.conversation ||
        msg?.message?.extendedTextMessage?.text ||
        msg?.message?.imageMessage?.caption ||
        msg?.message?.videoMessage?.caption ||
        ''
    ).trim();
}

function isConnectedAccountGroupCommand(msg) {
    if (!msg?.key?.fromMe || !(msg.key.remoteJid || '').endsWith('@g.us')) return false;

    const messageId = String(msg.key.id || '');
    if (!messageId || botGeneratedMessageIds.has(messageId)) {
        botGeneratedMessageIds.delete(messageId);
        return false;
    }
    if (processedConnectedAccountCommandIds.has(messageId)) return false;

    const text = extractText(msg);
    const isAgendaCommand =
        /^\/tambahagenda(?:\s|$)/i.test(text) ||
        /^\/aptikabot(?:\s|$)/i.test(text) ||
        /^(?:!jadwal|\/jadwal|!schedule|\/schedule|!agenda)\s+(?:list|daftar|lihat|tampil|cek|tambah|add|create|buat|baru|ubah|edit|update|ganti|hapus|delete|del|remove|batal)\b/i.test(text) ||
        /^(?:\/hapusagenda|!hapusagenda|\/ubahagenda|!ubahagenda|\/editagenda|!editagenda)\b/i.test(text) ||
        /^(?:ya|y|yes|yakin|lanjut|hapus|ok|batal|tidak|no|cancel|ga|gak)$/i.test(text);
    const isGroupModeCommand = /^!bot\s+(?:on|silent|off)$/i.test(text);

    if (!isAgendaCommand && !isGroupModeCommand) return false;
    rememberMessageId(processedConnectedAccountCommandIds, messageId);
    return true;
}

module.exports = {
    rememberBotGeneratedMessage,
    isConnectedAccountGroupCommand,
};
