// aptika_be/wa-bot/waHandler.js
const fs = require('fs');
const path = require('path');
const aiService = require('./aiService');
const scheduleService = require('./scheduleService');
const {
    checkCommandRateLimit,
    getCommandMuteStatus,
    shouldRateLimitCommand,
} = require('./commandRateLimiter');
const { getBotState } = require('./waService');

// File penyimpanan lokal untuk Automation Manual, Agenda Scheduling, & Konfigurasi Cron
const AUTOMATION_FILE = path.join(__dirname, 'data_automations.json');
const AGENDA_FILE = path.join(__dirname, 'data_agendas.json');
const SCHEDULE_CONFIG_FILE = path.join(__dirname, 'data_schedule_config.json');

// Kata kunci wajib agar bot bekerja di WhatsApp: "/aptika [tujuan]"
const APTIKA_PREFIX_PATTERN = /^\/aptika(?:\s+([\s\S]*))?$/i;

// State Konfigurasi Smart Chat AI
let aiConfig = {
    enabled: true,
    tone: 'ramah', // 'ramah' | 'formal'
};

// Default konfigurasi auto-broadcast cron
const DEFAULT_SCHEDULE_CONFIG = {
    autoBroadcastEnabled: true,
    cronTime: '07:00',
    targetGroupJid: '120363416320868172@g.us',
    targetGroupJids: ['120363416320868172@g.us'],
    targetGroupName: 'Grup Koordinasi Bidang Aptika',
    includeSystemSummary: true,
    lastBroadcastAt: null,
    groupBotMode: 'on',
};

// Default aturan jawaban manual (Automation)
const DEFAULT_AUTOMATIONS = [
    {
        id: 1,
        keyword: 'jam kerja',
        reply: 'Jam operasional Bidang APTIKA Diskominfo Jabar adalah Senin - Jumat, pukul 07:30 - 16:00 WIB.',
    },
    {
        id: 2,
        keyword: 'alamat kantor',
        reply: 'Diskominfo Provinsi Jawa Barat berlokasi di Jl. Tamansari No. 55, Bandung.',
    },
    {
        id: 3,
        keyword: 'bantuan tte',
        reply: 'Untuk pengajuan Tanda Tangan Elektronik (TTE) dan spesimen, silakan akses modul Administrasi Surat atau SMKI di portal Aptika Tools.',
    },
];

function loadJsonFile(filePath, fallbackData) {
    try {
        if (!fs.existsSync(filePath)) {
            fs.writeFileSync(filePath, JSON.stringify(fallbackData, null, 2));
            return fallbackData;
        }
        return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } catch {
        return fallbackData;
    }
}

function saveJsonFile(filePath, data) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function getAiConfig() {
    return aiConfig;
}

function setAiConfig(updates) {
    if (typeof updates.enabled === 'boolean') aiConfig.enabled = updates.enabled;
    if (updates.tone === 'ramah' || updates.tone === 'formal') aiConfig.tone = updates.tone;
    return aiConfig;
}

function getScheduleConfig() {
    return {
        ...DEFAULT_SCHEDULE_CONFIG,
        ...loadJsonFile(SCHEDULE_CONFIG_FILE, DEFAULT_SCHEDULE_CONFIG),
    };
}

function setScheduleConfig(updates = {}) {
    const current = getScheduleConfig();
    const incomingJids = Array.isArray(updates.targetGroupJids)
        ? updates.targetGroupJids.map((j) => String(j).trim()).filter(Boolean)
        : typeof updates.targetGroupJid === 'string' && updates.targetGroupJid.trim()
            ? [updates.targetGroupJid.trim()]
            : current.targetGroupJids || (current.targetGroupJid ? [current.targetGroupJid] : []);

    const next = {
        ...current,
        ...(typeof updates.autoBroadcastEnabled === 'boolean'
            ? { autoBroadcastEnabled: updates.autoBroadcastEnabled }
            : {}),
        ...(updates.cronTime ? { cronTime: String(updates.cronTime).trim() } : {}),
        targetGroupJids: incomingJids,
        targetGroupJid: incomingJids[0] || current.targetGroupJid || '',
        ...(typeof updates.targetGroupName === 'string'
            ? { targetGroupName: updates.targetGroupName.trim() }
            : {}),
        ...(typeof updates.includeSystemSummary === 'boolean'
            ? { includeSystemSummary: updates.includeSystemSummary }
            : {}),
        ...(updates.groupBotMode === 'on' || updates.groupBotMode === 'silent' || updates.groupBotMode === 'off'
            ? { groupBotMode: updates.groupBotMode }
            : {}),
        ...(updates.lastBroadcastAt ? { lastBroadcastAt: updates.lastBroadcastAt } : {}),
    };
    saveJsonFile(SCHEDULE_CONFIG_FILE, next);
    return next;
}

function getAutomations() {
    return loadJsonFile(AUTOMATION_FILE, DEFAULT_AUTOMATIONS);
}

function addAutomation(keyword, reply) {
    const list = getAutomations();
    const newItem = {
        id: Date.now(),
        keyword: keyword.trim().toLowerCase(),
        reply: reply.trim(),
    };
    list.unshift(newItem);
    saveJsonFile(AUTOMATION_FILE, list);
    return newItem;
}

function deleteAutomation(id) {
    const list = getAutomations().filter((item) => String(item.id) !== String(id));
    saveJsonFile(AUTOMATION_FILE, list);
    return list;
}

// Perintah mengubah agenda harus tetap sampai ke AI walau kebetulan memuat kata kunci
// (misalnya "tambah agenda sosialisasi jam kerja").
const SCHEDULE_CHANGE_PATTERN =
    /\b(tambah|tambahkan|buat|buatkan|catat|jadwalkan|ubah|ganti|geser|pindah|pindahkan|undur|majukan|hapus|batalkan)\b/i;

function normalizeForKeyword(text) {
    return String(text ?? '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/**
 * Cari jawaban otomatis yang kata kuncinya muncul utuh di dalam pesan ("aset" tidak cocok dengan
 * "asetnya"). Jika beberapa cocok, kata kunci terpanjang (paling spesifik) yang dipakai.
 */
function findAutomationReply(text, automations = getAutomations()) {
    const message = normalizeForKeyword(text);
    if (!message) return null;
    const isScheduleChange = SCHEDULE_CHANGE_PATTERN.test(message);

    const matches = automations
        .map((item) => ({ keyword: normalizeForKeyword(item.keyword), reply: item.reply }))
        .filter(({ keyword, reply }) => {
            if (!keyword || !reply) return false;
            if (message === keyword) return true;
            return !isScheduleChange && ` ${message} `.includes(` ${keyword} `);
        })
        .sort((a, b) => b.keyword.length - a.keyword.length);

    return matches[0]?.reply || null;
}

function extractStartMinutes(waktuStr = '') {
    const match = waktuStr.match(/(\d{1,2})[.:](\d{2})/);
    if (!match) return 9999;
    return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

function getIndonesianDateLabel(offsetDays = 0) {
    const date = new Date();
    date.setDate(date.getDate() + offsetDays);
    return date.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    });
}

async function getAgendas(filters = {}) {
    return await scheduleService.getSchedulesFromDb(filters);
}

async function addAgenda(payload) {
    return await scheduleService.addScheduleToDb(payload);
}

async function deleteAgenda(id, actor = {}) {
    return await scheduleService.deleteScheduleFromDb(id, actor);
}

function getGroupBotMode() {
    return getScheduleConfig().groupBotMode || 'on';
}

function setGroupBotMode(mode) {
    if (!['on', 'silent', 'off'].includes(mode)) {
        throw new Error('Mode chatbot grup harus on, silent, atau off.');
    }
    return setScheduleConfig({ groupBotMode: mode }).groupBotMode;
}

async function markAgendasSent() {
    const list = await scheduleService.markSchedulesSentInDb();
    setScheduleConfig({
        lastBroadcastAt: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
    });
    return list;
}

// Generator Format Resmi "Agenda Bidang Aptika"
function formatOfficialAgenda(agendas, customDateLabel) {
    const dateLabel = (customDateLabel || '').trim() || getIndonesianDateLabel(0);
    const sorted = [...agendas].sort(
        (a, b) => extractStartMinutes(a.waktu) - extractStartMinutes(b.waktu)
    );

    const body = sorted
        .map((item, idx) => scheduleService.formatSingleScheduleItem(item, idx + 1))
        .join('\n\n');

    return `Agenda Bidang Aptika\n${dateLabel}\n\n${body}`;
}

/**
 * Bersihkan jawaban bot dari ikon/emoji dan penanda ID internal jadwal.
 * Dipakai untuk SEMUA balasan, termasuk jawaban Gemini yang mungkin tetap menyisipkan emoji.
 */
function stripDecorativeIcons(text) {
    return String(text ?? '')
        .replace(/\[ID:\s*#?\d+\]\s*/gi, '')
        .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{20E3}\u{200D}]/gu, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/^[ \t]+|[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function extractQuotedMessageText(msg) {
    const unwrapMessage = (content) => {
        let current = content;
        while (current) {
            const nestedMessage =
                current.ephemeralMessage?.message ||
                current.viewOnceMessage?.message ||
                current.viewOnceMessageV2?.message;
            if (!nestedMessage) break;
            current = nestedMessage;
        }
        return current || {};
    };

    const message = unwrapMessage(msg?.message);
    const contextInfo = [
        message.extendedTextMessage?.contextInfo,
        message.imageMessage?.contextInfo,
        message.videoMessage?.contextInfo,
        message.documentMessage?.contextInfo,
    ].find((context) => context?.quotedMessage);
    if (!contextInfo) return '';

    const quotedMessage = unwrapMessage(contextInfo.quotedMessage);
    return String(
        quotedMessage.conversation ||
            quotedMessage.extendedTextMessage?.text ||
            quotedMessage.imageMessage?.caption ||
            quotedMessage.videoMessage?.caption ||
            quotedMessage.documentMessage?.caption ||
            ''
    ).trim();
}

/**
 * Di WhatsApp (grup maupun personal), bot hanya bekerja jika pesan diawali "/aptika".
 */
function checkGroupAutoReplyTrigger(_msg, rawText) {
    const clean = String(rawText || '').trim();
    if (APTIKA_PREFIX_PATTERN.test(clean)) {
        return { shouldReply: true, reason: 'trigger:/aptika', cleanedText: clean };
    }
    return { shouldReply: false, cleanedText: clean };
}

// Balasan singkat saat pengguna hanya mengetik "/aptika"
function buildGreetingText(pushName) {
    return (
        `Halo *${pushName}*! Ada yang bisa saya bantu?\n\n` +
        `Perintah serbaguna:\n` +
        '`/aptika [pertanyaan atau perintah]`\n\n' +
        `Contoh:\n` +
        '`/aptika jadwal hari ini`\n' +
        '`/aptika info magang`'
    );
}

function buildMenuText(pushName, isWebChat) {
    const p = isWebChat ? '' : '/aptika ';
    return (
        `Halo ${pushName}, berikut cara memakai bot Aptika.\n\n` +
        `Tulis tujuanmu dengan bahasa sehari-hari setelah /aptika, misalnya:\n` +
        `/aptika jadwal hari ini\n` +
        `/aptika tambah agenda rapat SPBE besok jam 10.00 sampai 12.00 di RR Bidang Aptika\n` +
        `/aptika pindahkan rapat SPBE ke jam 13.00\n` +
        `/aptika hapus agenda rapat SPBE besok\n` +
        `/aptika siapa saja anak magang yang sedang aktif\n\n` +
        `Perintah langsung:\n` +
        `${p}/menu\n` +
        `${p}/jadwal list [hari ini | besok | minggu ini | semua | tanggal]\n` +
        `${p}/jadwal tambah <judul> | <tanggal> | <mulai> | <selesai> | <lokasi> | <peserta>\n` +
        `${p}/agenda\n` +
        `${p}/idgrup\n` +
        `${p}/bot on | silent | off (khusus admin, di grup)`
    );
}

async function handleIncomingMessage(msg, sendSafeMessageRaw, passedBotUser = null) {
    if (!msg || !msg.key) return;
    if (msg.key.fromMe && !msg.connectedAccountCommand) return; // Abaikan echo dari pesan yang dikirim bot

    const senderJid = msg.key.remoteJid || '';
    if (!senderJid || senderJid === 'status@broadcast' || senderJid.endsWith('@broadcast')) return;

    // Semua balasan bot dibersihkan dari ikon/emoji sebelum dikirim
    const sendSafeMessage = (jid, text, quoted) => sendSafeMessageRaw(jid, stripDecorativeIcons(text), quoted);

    const pushName = msg.pushName || 'Rekan Aptika';
    const contextModule = msg.contextModule || '';
    const isGroup = senderJid.endsWith('@g.us');
    const isWebChat = senderJid === 'web-dashboard@aptika' || senderJid === 'floating-widget@aptika';
    const botUser = passedBotUser || getBotState()?.user || null;

    const rawTextMessage = (
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        msg.message?.imageMessage?.caption ||
        msg.message?.videoMessage?.caption ||
        ''
    ).trim();
    if (!rawTextMessage) return;

    // 1. Di WhatsApp, bot HANYA bekerja untuk pesan berawalan "/aptika". Di web chat dashboard awalan opsional.
    const prefixMatch = rawTextMessage.match(APTIKA_PREFIX_PATTERN);
    if (!isWebChat && !prefixMatch) return;
    let textMessage = (prefixMatch ? prefixMatch[1] || '' : rawTextMessage).trim();

    if (isGroup && getGroupBotMode() === 'off' && !/^\/bot\s+(on|silent|off)$/i.test(textMessage)) return;

    // "/aptika" saja: cukup sapaan singkat dan contoh perintah serbaguna
    if (!textMessage) {
        await sendSafeMessage(senderJid, buildGreetingText(pushName), msg);
        return;
    }

    const quotedText = extractQuotedMessageText(msg);

    // Identitas pengirim sebenarnya (di grup menggunakan msg.key.participant, bukan ID grup)
    const { rawSenderJid, senderPhone, senderLid } = scheduleService.resolveActualSenderIdentity(msg);
    const actualSenderKey = senderPhone || senderLid || rawSenderJid || senderJid;

    const isPendingScheduleAction = scheduleService.isScheduleManagementCommand(textMessage, actualSenderKey);
    const isDeleteConfirmation =
        isPendingScheduleAction && scheduleService.isDeleteConfirmationReply(textMessage);

    if (!isWebChat) {
        if (getCommandMuteStatus(actualSenderKey).muted) return;
        if (shouldRateLimitCommand(textMessage, isPendingScheduleAction, isDeleteConfirmation)) {
            const rateLimit = checkCommandRateLimit(actualSenderKey);
            if (!rateLimit.allowed) {
                if (rateLimit.newlyMuted) {
                    await sendSafeMessage(
                        senderJid,
                        'Nomor ini dibisukan selama 15 menit karena melewati batas perintah. Pesan dari nomor ini akan diabaikan sampai masa mute berakhir.',
                        msg
                    );
                } else if (!rateLimit.muted) {
                    await sendSafeMessage(
                        senderJid,
                        'Perintah terlalu cepat. Mohon tunggu 10 detik sebelum mengirim perintah berikutnya.',
                        msg
                    );
                }
                return;
            }
        }
    }

    console.log(`[Pesan Masuk] ${pushName} (${isGroup ? `Grup ${senderJid} / Pengirim ${actualSenderKey}` : senderJid}): ${textMessage}`);

    // Percakapan yang sama (chat pribadi, atau per orang di dalam grup) memakai satu riwayat,
    // supaya bot ingat pesan sebelumnya, termasuk saat sedang menanyakan detail agenda.
    const conversationId = isGroup ? `${senderJid}:${actualSenderKey}` : senderJid;
    const replyAndRemember = async (replyText) => {
        await sendSafeMessage(senderJid, replyText, msg);
        aiService.appendConversationHistory(conversationId, textMessage, replyText);
    };

    // 2. Balasan konfirmasi hapus jadwal (/ya atau /batal) yang sedang menunggu
    if (isDeleteConfirmation) {
        try {
            const reply = await scheduleService.handleScheduleManagementCommand(msg, textMessage, botUser);
            await replyAndRemember(reply);
        } catch (err) {
            console.error('[Konfirmasi Hapus Jadwal Error]:', err.message);
            await sendSafeMessage(senderJid, `Terjadi kesalahan saat memproses konfirmasi: ${err.message}`, msg);
        }
        return;
    }

    // 3. Perintah langsung berawalan garis miring "/"
    if (textMessage.startsWith('/')) {
        const lowerText = textMessage.toLowerCase();
        const commandName = lowerText.split(/\s+/)[0];

        if (['/menu', '/help', '/bantuan', '/ping'].includes(commandName)) {
            await sendSafeMessage(senderJid, buildMenuText(pushName, isWebChat), msg);
            return;
        }

        if (commandName === '/bot') {
            const groupModeCommand = textMessage.match(/^\/bot\s+(on|silent|off)$/i);
            if (!isGroup) {
                await sendSafeMessage(senderJid, 'Perintah /bot hanya dapat dipakai di dalam grup.', msg);
                return;
            }
            if (!groupModeCommand) {
                await sendSafeMessage(senderJid, 'Format: /aptika /bot on, /aptika /bot silent, atau /aptika /bot off.', msg);
                return;
            }
            const auth = await scheduleService.verifySenderAuthorization(msg, botUser);
            if (!auth.authorized || auth.role !== 'admin') {
                await sendSafeMessage(
                    senderJid,
                    auth.authorized ? 'Hanya Admin WhatsApp yang dapat mengubah mode chatbot grup.' : auth.error,
                    msg
                );
                return;
            }
            const mode = groupModeCommand[1].toLowerCase();
            setGroupBotMode(mode);
            await sendSafeMessage(senderJid, `Mode chatbot grup sekarang ${mode.toUpperCase()}.`, msg);
            return;
        }

        if (['/idgrup', '/idgroup'].includes(commandName)) {
            await sendSafeMessage(senderJid, `ID Grup/Chat ini adalah:\n${senderJid}\nID Pengirim: ${actualSenderKey}`, msg);
            return;
        }

        if (['/agenda', '/rekapagenda'].includes(commandName)) {
            const agendas = await getAgendas({ date: scheduleService.getJakartaDateStr(0) });
            await sendSafeMessage(
                senderJid,
                agendas.length === 0
                    ? 'Belum ada agenda Bidang Aptika yang tercatat untuk hari ini.'
                    : formatOfficialAgenda(agendas),
                msg
            );
            return;
        }

        if (['/ya', '/batal'].includes(commandName)) {
            await sendSafeMessage(senderJid, 'Tidak ada penghapusan jadwal yang sedang menunggu konfirmasi.', msg);
            return;
        }

        if (scheduleService.isScheduleManagementCommand(textMessage, actualSenderKey)) {
            try {
                const cmdReply = await scheduleService.handleScheduleManagementCommand(msg, textMessage, botUser);
                await replyAndRemember(cmdReply);
            } catch (err) {
                console.error('[Error Command /jadwal]:', err.message);
                await sendSafeMessage(senderJid, `Terjadi kesalahan saat memproses perintah jadwal: ${err.message}`, msg);
            }
            return;
        }

        if (commandName === '/tambahagenda') {
            // Detail agenda dipahami oleh AI, sama seperti "/aptika tambah agenda ..."
            textMessage = `tambah agenda ${textMessage.replace(/^\/tambahagenda\s*/i, '')}`.trim();
        } else {
            await sendSafeMessage(
                senderJid,
                `Perintah ${commandName} tidak dikenal. Ketik ${isWebChat ? '' : '/aptika '}/menu untuk melihat perintah yang tersedia, atau tulis tujuanmu dengan bahasa biasa.`,
                msg
            );
            return;
        }
    }

    // 4. Jawaban otomatis dari dashboard: dipakai sebelum AI, dan tetap jalan saat AI nonaktif
    const automationReply = findAutomationReply(textMessage);
    if (automationReply) {
        await replyAndRemember(automationReply);
        return;
    }

    // 5. Bahasa bebas: maksud pesan dipahami Smart AI (Gemini), bukan pencocokan kata kunci
    if (!aiConfig.enabled) {
        await sendSafeMessage(
            senderJid,
            `Smart AI sedang nonaktif, jadi pesan bebas belum bisa dipahami. Gunakan perintah langsung, misalnya ${isWebChat ? '' : '/aptika '}/jadwal list atau ${isWebChat ? '' : '/aptika '}/menu.`,
            msg
        );
        return;
    }

    try {
        let activeSchedules = [];
        try {
            activeSchedules = await scheduleService.getSchedulesFromDb();
        } catch (err) {
            console.error('[AI Schedule Context Error]:', err.message);
        }
        const intent = await aiService.interpretScheduleIntent(
            textMessage,
            activeSchedules,
            actualSenderKey,
            aiService.getConversationHistory(conversationId),
            { quotedText }
        );

        if (intent && intent.intent === 'schedule_query') {
            const scheduleReply = await scheduleService.answerScheduleQuery(
                intent.queryText || textMessage,
                pushName,
                aiConfig.tone,
                actualSenderKey,
                aiService.getConversationHistory(conversationId),
                { startDate: intent.startDate, endDate: intent.endDate }
            );
            await replyAndRemember(scheduleReply);
            return;
        }

        if (intent && ['create', 'update', 'delete'].includes(intent.intent)) {
            const clarification = String(intent.clarification || '').trim().slice(0, 500);
            const replyForMissingDetails =
                'Saya bisa membantu menambahkan agenda. Mohon sebutkan nama kegiatan, tanggal, jam mulai, dan jam selesai. Lokasi dan peserta boleh ditambahkan.';
            let command = '';

            if (intent.intent === 'create') {
                const values = [intent.title, intent.date, intent.startTime, intent.endTime].map((value) =>
                    String(value || '').trim()
                );
                const optionalValues = [
                    String(intent.location || 'RR Bidang Aptika').trim(),
                    String(intent.participants || 'Tim Aptika').trim(),
                ];
                if (
                    values.some((value) => !value) ||
                    [...values, ...optionalValues].some((value) => /[|\r\n]/.test(value))
                ) {
                    await replyAndRemember(clarification || replyForMissingDetails);
                    return;
                }
                command = `/jadwal tambah ${[...values, ...optionalValues].join(' | ')}`;
            } else {
                const scheduleId = Number(intent.scheduleId);
                const matchedSchedule = activeSchedules.find((item) => Number(item.id) === scheduleId);
                if (!matchedSchedule) {
                    await replyAndRemember(
                        clarification ||
                            'Saya belum bisa memastikan agenda yang dimaksud. Sebutkan nama kegiatan dan tanggalnya agar saya tidak mengubah jadwal yang keliru.'
                    );
                    return;
                }

                if (intent.intent === 'delete') {
                    command = `/jadwal hapus ${scheduleId}`;
                } else {
                    const changes = intent.changes || {};
                    const fieldNames = {
                        title: 'judul',
                        date: 'tanggal',
                        startTime: 'mulai',
                        endTime: 'selesai',
                        location: 'lokasi',
                        participants: 'peserta',
                    };
                    const updates = Object.entries(fieldNames)
                        .filter(([key]) => changes[key] !== undefined && changes[key] !== null)
                        .map(([key, field]) => [field, String(changes[key]).trim()]);
                    if (updates.length === 0 || updates.some(([, value]) => !value || /[|\r\n]/.test(value))) {
                        await replyAndRemember(clarification || 'Perubahan apa yang ingin dilakukan pada agenda tersebut?');
                        return;
                    }
                    command = `/jadwal ubah ${scheduleId} | ${updates.map(([field, value]) => `${field}=${value}`).join(' | ')}`;
                }
            }

            const commandReply = await scheduleService.handleScheduleManagementCommand(msg, command, botUser);
            await replyAndRemember(commandReply);
            return;
        }
    } catch (err) {
        console.error('[AI Schedule Intent Error]:', err.message);
        await replyAndRemember('Maaf, permintaan jadwal belum dapat diproses karena terjadi kendala. Silakan coba kembali.');
        return;
    }

    // 6. Selain urusan jadwal: jawab dengan Smart AI berbasis data Aptika Tools
    try {
        const aiReply = await aiService.handleAiQuery(
            textMessage,
            pushName,
            aiConfig.tone,
            contextModule,
            actualSenderKey,
            { quotedText, conversationId }
        );
        if (aiReply) {
            await sendSafeMessage(senderJid, aiReply, msg);
            return;
        }
    } catch (err) {
        console.error('Error AI Service:', err.message);
    }

    await sendSafeMessage(
        senderJid,
        'Maaf, saya belum bisa menjawab saat ini. Silakan coba kembali sebentar lagi.',
        msg
    );
}

module.exports = {
    handleIncomingMessage,
    checkGroupAutoReplyTrigger,
    extractQuotedMessageText,
    stripDecorativeIcons,
    getAiConfig,
    setAiConfig,
    getScheduleConfig,
    setScheduleConfig,
    findAutomationReply,
    getAutomations,
    addAutomation,
    deleteAutomation,
    getAgendas,
    addAgenda,
    deleteAgenda,
    getGroupBotMode,
    setGroupBotMode,
    markAgendasSent,
    formatOfficialAgenda,
    getIndonesianDateLabel,
};
