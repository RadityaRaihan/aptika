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

    // Nomor bot sendiri hanya dianggap memberi perintah bila memakai kata kunci "/aptika"
    const text = extractText(msg);
    if (!/^\/aptika(?:\s|$)/i.test(text)) return false;
    rememberMessageId(processedConnectedAccountCommandIds, messageId);
    return true;
}

module.exports = {
    rememberBotGeneratedMessage,
    isConnectedAccountGroupCommand,
};
