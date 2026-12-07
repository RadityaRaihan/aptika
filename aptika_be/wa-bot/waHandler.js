// aptika_be/wa-bot/waHandler.js
const fs = require('fs');
const path = require('path');
const db = require('./db');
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

// Smart Parser: Pecah ketikan /tambahagenda menjadi { waktu, kegiatan, lokasi, peserta }
async function parseAgendaInput(rawText) {
    const cleanText = rawText.trim();

    // Opsi A: Pakai pemisah "|" -> /tambahagenda 10.00 - Selesai | Rapat Tim | RR Bidang Aptika | Dwi, Angga
    if (cleanText.includes('|')) {
        const parts = cleanText.split('|').map((p) => p.trim());
        const waktuRaw = parts[0] || '09.00 - Selesai';
        const lokasiRaw = parts[2] || '';
        return {
            waktu: waktuRaw.toLowerCase().startsWith('pk') ? waktuRaw : `Pk. ${waktuRaw}`,
            kegiatan: parts[1] || cleanText,
            lokasi: lokasiRaw
                ? lokasiRaw.includes(':')
                    ? lokasiRaw
                    : `Lokasi : ${lokasiRaw}`
                : '',
            peserta: parts[3] ? parts[3].replace(/^\(|\)$/g, '') : 'Tim Aptika',
        };
    }

    // Opsi B: Multi-baris (Enter) persis seperti format WA resmi
    const lines = cleanText.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 2) {
        let waktu = lines[0];
        if (!waktu.toLowerCase().startsWith('pk')) waktu = `Pk. ${waktu}`;
        const kegiatan = lines[1];
        const lokasiLines = [];
        let peserta = '';

        for (let i = 2; i < lines.length; i++) {
            const line = lines[i];
            if (line.startsWith('(') && line.endsWith(')')) {
                peserta = line.slice(1, -1).trim();
            } else {
                lokasiLines.push(line);
            }
        }

        return {
            waktu,
            kegiatan,
            lokasi: lokasiLines.join('\n'),
            peserta: peserta || 'Tim Aptika',
        };
    }

    // Opsi C: 1 baris kalimat bebas -> ekstrak via Smart AI / NLP parser
    if (typeof aiService?.extractAgendaFromFreeTextLocal === 'function') {
        return aiService.extractAgendaFromFreeTextLocal(cleanText);
    }

    const timeMatch = cleanText.match(/(\d{1,2}[.:]\d{2}(?:\s*[-–]\s*(?:\d{1,2}[.:]\d{2}|selesai)(?:\s*wib)?)?)/i);
    return {
        waktu: timeMatch ? `Pk. ${timeMatch[1]}` : 'Pk. 09.00 - Selesai',
        kegiatan: timeMatch ? cleanText.replace(timeMatch[0], '').trim() || cleanText : cleanText,
        lokasi: '',
        peserta: 'Tim Aptika',
    };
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
 * Balas pesan grup hanya jika memakai prefix, trigger resmi, atau mention bot.
 */
function checkGroupAutoReplyTrigger(_msg, rawText) {
    const clean = String(rawText || '').trim();
    if (/^\/aptikabot(?:\s|$)/i.test(clean)) {
        return { shouldReply: true, reason: 'trigger:/aptikabot', cleanedText: clean };
    }

    return { shouldReply: false, cleanedText: clean };
}

async function handleIncomingMessage(msg, sendSafeMessage, passedBotUser = null) {
    if (!msg || !msg.key) return;
    if (msg.key.fromMe && !msg.connectedAccountCommand) return; // Abaikan echo dari pesan yang dikirim bot

    const senderJid = msg.key.remoteJid || '';
    if (!senderJid || senderJid === 'status@broadcast' || senderJid.endsWith('@broadcast')) return;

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

    const quotedText = extractQuotedMessageText(msg);
    const hasAptikaPrefix = /^\/aptikabot(?:\s|$)/i.test(rawTextMessage);
    const aptikaBotCommand = rawTextMessage.match(/^\/aptikabot(?:\s+([\s\S]*))?$/i);
    let textMessage = aptikaBotCommand
        ? aptikaBotCommand[1]?.trim() || 'menu'
        : rawTextMessage;

    // Identitas pengirim sebenarnya (di grup menggunakan msg.key.participant, bukan ID grup)
    const { rawSenderJid, senderPhone, senderLid } = scheduleService.resolveActualSenderIdentity(msg);
    const actualSenderKey = senderPhone || senderLid || rawSenderJid || senderJid;

    const isPendingScheduleAction = scheduleService.isScheduleManagementCommand(textMessage, actualSenderKey);
    const isDeleteConfirmation =
        isPendingScheduleAction && scheduleService.isDeleteConfirmationReply(textMessage);
    const groupTriggerCheck = isGroup
        ? checkGroupAutoReplyTrigger(msg, rawTextMessage, botUser)
        : null;
    if (
        !isWebChat &&
        !hasAptikaPrefix &&
        !(isPendingScheduleAction && isDeleteConfirmation)
    ) {
        return;
    }
    if (
        quotedText &&
        !hasAptikaPrefix &&
        !isPendingScheduleAction &&
        !isWebChat &&
        !groupTriggerCheck?.shouldReply
    ) {
        return;
    }
    if (isGroup && !isPendingScheduleAction && !groupTriggerCheck.shouldReply) return;

    if (!isWebChat) {
        if (getCommandMuteStatus(actualSenderKey).muted) return;
        if (shouldRateLimitCommand(textMessage, isPendingScheduleAction, isDeleteConfirmation)) {
            const rateLimit = checkCommandRateLimit(actualSenderKey);
            if (!rateLimit.allowed) {
                if (rateLimit.newlyMuted) {
                    await sendSafeMessage(
                        senderJid,
                        '⛔ Nomor ini dibisukan selama 15 menit karena melewati batas perintah. Pesan chatbot dari nomor ini akan diabaikan sampai masa mute berakhir.',
                        msg
                    );
                } else if (!rateLimit.muted) {
                    await sendSafeMessage(
                        senderJid,
                        '⏳ Perintah terlalu cepat. Mohon tunggu 10 detik sebelum mengirim perintah berikutnya.',
                        msg
                    );
                }
                return;
            }
        }
    }

    // FITUR 4: Jika di Grup WhatsApp, hanya balas jika:
    // pesan diawali /aptikabot, ATAU pengirim sedang membalas konfirmasi hapus jadwalnya
    if (isGroup) {
        const groupModeCommand = textMessage.match(/^\/bot\s+(on|silent|off)$/i);
        if (groupModeCommand) {
            const auth = await scheduleService.verifySenderAuthorization(msg, botUser);
            if (!auth.authorized || auth.role !== 'admin') {
                await sendSafeMessage(
                    senderJid,
                    auth.authorized
                        ? '⛔ Hanya Admin WhatsApp yang dapat mengubah mode chatbot grup.'
                        : auth.error,
                    msg
                );
                return;
            }
            const mode = groupModeCommand[1].toLowerCase();
            setGroupBotMode(mode);
            await sendSafeMessage(senderJid, `✅ Mode chatbot grup sekarang *${mode.toUpperCase()}*.`, msg);
            return;
        }

        const groupBotMode = getGroupBotMode();
        if (groupBotMode === 'off') return;

        const isPendingConfirm = scheduleService.isScheduleManagementCommand(textMessage, actualSenderKey);
        if (!isPendingConfirm) {
            const groupCheck = groupTriggerCheck;
            if (!groupCheck.shouldReply) {
                return; // Abaikan obrolan grup biasa agar tidak spam
            }
            if (!hasAptikaPrefix && groupCheck.cleanedText !== rawTextMessage) {
                textMessage = groupCheck.cleanedText || 'menu';
            }
            console.log(`[Fitur 4 - Group Trigger Active] Grup=${senderJid} | Sender=${actualSenderKey} | Reason=${groupCheck.reason}`);
        }
    }

    const lowerText = textMessage.toLowerCase();
    console.log(`[Pesan Masuk] ${pushName} (${isGroup ? `Grup ${senderJid} / Pengirim ${actualSenderKey}` : senderJid}): ${textMessage}`);

    if (/^(hai|halo|hi|hey)(?:\s+(?:kak|kakak|semua))?[!.?]*$/i.test(textMessage)) {
        await sendSafeMessage(senderJid, `Hai juga, *${pushName}*! Ada yang bisa saya bantu?`, msg);
        return;
    }

    const hasExplicitScheduleCommand =
        /^(!jadwal|\/jadwal|!schedule|\/schedule|\/tambahagenda|\/hapusagenda|\/ubahagenda|\/editagenda|\/agenda)\b/i.test(
            textMessage
        );
    const isMenuCommand = ['menu', 'ping', '/help', 'help', 'bantuan'].includes(lowerText);
    if (
        aptikaBotCommand &&
        !isMenuCommand &&
        !quotedText &&
        !hasExplicitScheduleCommand &&
        !scheduleService.isScheduleManagementCommand(textMessage, actualSenderKey)
    ) {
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
                actualSenderKey
            );

            if (intent && intent.intent !== 'none') {
                if (intent.intent === 'schedule_query') {
                    const scheduleReply = await scheduleService.answerScheduleQuery(
                        intent.queryText || textMessage,
                        pushName,
                        aiConfig.tone,
                        actualSenderKey
                    );
                    await sendSafeMessage(senderJid, scheduleReply, msg);
                    return;
                }

                if (intent.intent === 'create' || intent.intent === 'update' || intent.intent === 'delete') {
                    const clarification = String(intent.clarification || '').trim().slice(0, 500);
                    const replyForMissingDetails =
                        'Saya bisa membantu mengelola agenda. Mohon lengkapi nama kegiatan, tanggal, jam mulai, dan jam selesai agar jadwal tidak dibuat dengan detail yang keliru.';
                    let command = '';

                    if (intent.intent === 'create') {
                        const values = [
                            intent.title,
                            intent.date,
                            intent.startTime,
                            intent.endTime,
                        ].map((value) => String(value || '').trim());
                        if (values.some((value) => !value) || values.some((value) => /[|\r\n]/.test(value))) {
                            await sendSafeMessage(
                                senderJid,
                                clarification || replyForMissingDetails,
                                msg
                            );
                            return;
                        }
                        const optionalValues = [
                            String(intent.location || 'RR Bidang Aptika').trim(),
                            String(intent.participants || 'Tim Aptika').trim(),
                        ];
                        if (optionalValues.some((value) => /[|\r\n]/.test(value))) {
                            await sendSafeMessage(senderJid, replyForMissingDetails, msg);
                            return;
                        }
                        command = `/jadwal tambah ${[
                            ...values,
                            ...optionalValues,
                        ].join(' | ')}`;
                    } else {
                        const scheduleId = Number(intent.scheduleId);
                        const matchedSchedule = activeSchedules.find(
                            (item) => Number(item.id) === scheduleId
                        );
                        if (!matchedSchedule) {
                            await sendSafeMessage(
                                senderJid,
                                clarification ||
                                    'Saya belum bisa memastikan agenda yang dimaksud. Sebutkan nama kegiatan dan tanggalnya agar saya tidak mengubah jadwal yang keliru.',
                                msg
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
                            if (
                                updates.length === 0 ||
                                updates.some(([, value]) => !value || /[|\r\n]/.test(value))
                            ) {
                                await sendSafeMessage(
                                    senderJid,
                                    clarification || 'Perubahan apa yang ingin dilakukan pada agenda tersebut?',
                                    msg
                                );
                                return;
                            }
                            command = `/jadwal ubah ${scheduleId} | ${updates
                                .map(([field, value]) => `${field}=${value}`)
                                .join(' | ')}`;
                        }
                    }

                    const commandReply = await scheduleService.handleScheduleManagementCommand(
                        msg,
                        command,
                        botUser
                    );
                    await sendSafeMessage(senderJid, commandReply, msg);
                    return;
                }
            }
        } catch (err) {
            console.error('[AI Schedule Intent Error]:', err.message);
            await sendSafeMessage(
                senderJid,
                'Maaf, permintaan jadwal belum dapat diproses karena terjadi kendala. Silakan coba kembali.',
                msg
            );
            return;
        }
    }

    // 0. FITUR 3: Command Manajemen Schedule Lengkap (/jadwal tambah, /jadwal ubah, /jadwal hapus, /jadwal list, + konfirmasi YA/BATAL)
    if (scheduleService.isScheduleManagementCommand(textMessage, actualSenderKey)) {
        try {
            const cmdReply = await scheduleService.handleScheduleManagementCommand(msg, textMessage, botUser);
            await sendSafeMessage(senderJid, cmdReply, msg);
            return;
        } catch (err) {
            console.error('[Fitur 3 - Error Command /jadwal]:', err.message);
            await sendSafeMessage(senderJid, `⚠️ Terjadi kesalahan saat memproses perintah jadwal: ${err.message}`, msg);
            return;
        }
    }

    // 1. Perintah Khusus Grup / Personal: /tambahagenda
    if (lowerText.startsWith('/tambahagenda')) {
        const rawInput = textMessage.replace(/^\/tambahagenda\s*/i, '').trim();
        if (!rawInput) {
            await sendSafeMessage(
                senderJid,
                'Format penambahan agenda:\n\n' +
                '*Cara 1 (Command Lengkap /jadwal):*\n' +
                '`/jadwal tambah Rapat SPBE | hari ini | 14:00 | 15:30 | RR Bidang Aptika`\n\n' +
                '*Cara 2 (Pemisah | Cepat):*\n' +
                '`/tambahagenda 10.00 - Selesai | Desk Aplikasi Dinas Sosial | RR Bidang Aptika | Tim Layanan`\n\n' +
                '*Cara 3 (Kalimat Bebas):*\n' +
                '`/tambahagenda Jam 13.00 - Selesai Optimalisasi Aplikasi Dishut di Kantor Dishut peserta Kabid, Mdeni, Dwi`',
                msg
            );
            return;
        }

        const parsed = await parseAgendaInput(rawInput);
        const created = await addAgenda({
            ...parsed,
            sender: pushName,
            source: isGroup ? 'Grup WhatsApp' : senderJid === 'floating-widget@aptika' ? 'Asisten Aptika Tools' : isWebChat ? 'Web Chat' : 'Chat Personal',
            scheduleFor: 'Besok 07:00 WIB',
            created_by_phone: actualSenderKey,
            actor_name: pushName,
        });

        await sendSafeMessage(senderJid, scheduleService.formatSingleScheduleItem(parsed, 1), msg);
        return;
    }

    // 2. Cek Format Resmi Siaran (/agenda atau rekap agenda)
    if (['/agenda', 'rekap agenda'].includes(lowerText)) {
        const todayStr = scheduleService.getJakartaDateStr(0);
        const agendas = await getAgendas({ date: todayStr });
        if (agendas.length === 0) {
            await sendSafeMessage(senderJid, 'Belum ada agenda Bidang Aptika yang tercatat untuk hari ini. Ketik */tambahagenda [detail]* atau */jadwal tambah* untuk menambahkan.', msg);
            return;
        }
        await sendSafeMessage(senderJid, formatOfficialAgenda(agendas), msg);
        return;
    }

    // 2b. FITUR 2: Pertanyaan Tampilan Schedule (Bahasa Sehari-hari: hari ini, besok, minggu ini, 2 pertama, kedua aja, dll.)
    if (!quotedText && scheduleService.isLikelyScheduleQuestion(textMessage)) {
        try {
            const scheduleReply = await scheduleService.answerScheduleQuery(
                textMessage,
                pushName,
                aiConfig.tone,
                actualSenderKey
            );
            await sendSafeMessage(senderJid, scheduleReply, msg);
            return;
        } catch (err) {
            console.error('[Fitur 2 - Error Schedule Query]:', err.message);
        }
    }

    // 3. Cek ID Grup
    if (lowerText === '/idgrup' || lowerText === '/idgroup') {
        await sendSafeMessage(senderJid, `ID Grup/Chat ini adalah:\n*${senderJid}*\nID Pengirim: *${actualSenderKey}*`, msg);
        return;
    }

    // 6. Menu Utama
    if (['menu', 'ping', '/help', 'bantuan'].includes(lowerText)) {
        const reply =
            `Halo *${pushName}*! Ada yang bisa saya bantu?\n\n` +
            `Perintah serbaguna:\n` +
            `\`/aptikabot [pertanyaan atau perintah]\`\n\n` +
            `Contoh:\n` +
            `\`/aptikabot jadwal hari ini\`\n` +
            `\`/aptikabot info magang\`\n\n` +
            `Kelola jadwal:\n` +
            `\`/aptikabot /jadwal list\`\n` +
            `\`/aptikabot /jadwal tambah <judul> | <tgl> | <mulai> | <selesai> | <lokasi>\`\n` +
            `\`/aptikabot /jadwal ubah <id> | <field>=<nilai>\`\n` +
            `\`/aptikabot /jadwal hapus <id>\`\n` +
            `\`/aptikabot /tambahagenda [detail]\`\n\n` +
            `Mode grup (admin): \`/aptikabot /bot on\`, \`/aptikabot /bot silent\`, \`/aptikabot /bot off\``;
        await sendSafeMessage(senderJid, reply, msg);
        return;
    }

    // 7. Baca Tabel 'magangs'
    if (lowerText === 'info magang' || lowerText === 'magang november') {
        try {
            if (lowerText.includes('november')) {
                const [novRows] = await db.query(
                    "SELECT * FROM magangs WHERE (MONTH(tgl_mulai_magang) <= 11 AND MONTH(tgl_selesai_magang) >= 11) OR MONTH(created_at) = 11"
                );
                let daftarNov = '';
                if (novRows.length > 0) {
                    daftarNov =
                        '\n\n*Daftar Anak Magang (November):*\n' +
                        novRows
                            .slice(0, 15)
                            .map((item, i) => `${i + 1}. *${item.nama}* (${item.nama_kampus || '-'})`)
                            .join('\n');
                }
                const reply = `Halo *${pushName}*, berikut data *Magang Bulan November*:\n\nJumlah tercatat: *${novRows.length} mahasiswa*${daftarNov}`;
                await sendSafeMessage(senderJid, reply, msg);
                return;
            }

            const [allRows] = await db.query('SELECT * FROM magangs');
            const [activeRows] = await db.query(
                'SELECT * FROM magangs WHERE CURDATE() BETWEEN tgl_mulai_magang AND tgl_selesai_magang'
            );

            let daftarNama = '';
            const rowsToShow = activeRows.length > 0 ? activeRows : allRows;
            if (rowsToShow.length > 0) {
                daftarNama =
                    '\n\n*Daftar Anak Magang:*\n' +
                    rowsToShow
                        .slice(0, 10)
                        .map((item, i) => `${i + 1}. *${item.nama}* (${item.nama_kampus || '-'})`)
                        .join('\n');
            }

            const reply = `Halo *${pushName}*, berikut ringkasan data *Magang Aptika Tools*:\n\n- *Total Mahasiswa Magang:* ${allRows.length} terdaftar\n- *Sedang Aktif Magang:* ${activeRows.length} mahasiswa${daftarNama}`;
            await sendSafeMessage(senderJid, reply, msg);
        } catch (err) {
            await sendSafeMessage(senderJid, `Maaf, gagal membaca tabel magangs: ${err.message}`, msg);
        }
        return;
    }

    // 8. Jika Smart Chat AI Nonaktif, jalankan handler keyword dasar
    if (!aiConfig.enabled) {
        if (
            lowerText.includes('pegawai') ||
            lowerText.includes('aset') ||
            lowerText.includes('tugas') ||
            lowerText.includes('surat') ||
            lowerText.includes('nota dinas') ||
            lowerText.includes('pentest') ||
            lowerText.includes('kerentanan') ||
            lowerText.includes('perubahan') ||
            lowerText.includes('rfc') ||
            lowerText.includes('spd') ||
            lowerText.includes('magang') ||
            lowerText.includes('ringkasan')
        ) {
            const directReply = await aiService.handleAiQuery(
                textMessage,
                pushName,
                'formal',
                contextModule,
                actualSenderKey,
                {
                    quotedText,
                    conversationId: isGroup ? `${senderJid}:${actualSenderKey}` : senderJid,
                }
            );
            if (directReply) {
                await sendSafeMessage(senderJid, directReply, msg);
                return;
            }
        }

        if (isWebChat) {
            await sendSafeMessage(
                senderJid,
                'Smart Chat AI sedang *NONAKTIF (OFF)*. Silakan aktifkan Smart Chat AI atau gunakan perintah *\/aptikabot [pertanyaan]*, misalnya *\/aptikabot jadwal hari ini* atau *\/aptikabot info magang*.',
                msg
            );
        }
        return;
    }

    // 9. Smart Chat AI (Aktif): menjawab seluruh pertanyaan seputar Aptika Tools secara dinamis dengan Gemini berbasis Database
    try {
        const aiReply = await aiService.handleAiQuery(
            textMessage,
            pushName,
            aiConfig.tone,
            contextModule,
            actualSenderKey,
                {
                    quotedText,
                    conversationId: isGroup ? `${senderJid}:${actualSenderKey}` : senderJid,
                }
        );
        if (aiReply) {
            await sendSafeMessage(senderJid, aiReply, msg);
            return;
        }
    } catch (err) {
        console.error('Error AI Service:', err.message);
    }

    if (isWebChat) {
        await sendSafeMessage(
            senderJid,
            'Maaf, pertanyaan belum dikenali. Coba ketik *\/aptikabot [pertanyaan]*, misalnya *\/aptikabot jadwal hari ini*, *\/aptikabot info magang*, atau *\/aptikabot menu*.',
            msg
        );
    }
}

module.exports = {
    handleIncomingMessage,
    checkGroupAutoReplyTrigger,
    extractQuotedMessageText,
    getAiConfig,
    setAiConfig,
    getScheduleConfig,
    setScheduleConfig,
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
