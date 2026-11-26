const cron = require('node-cron');
const { sendSafeMessage, getBotState } = require('./waService');
const {
    getAgendas,
    formatOfficialAgenda,
    markAgendasSent,
    getScheduleConfig,
} = require('./waHandler');
const { getSystemStatsSummary } = require('./aiService');

let lastTriggeredMinute = '';

async function executeScheduledBroadcast(force = false) {
    const config = getScheduleConfig();
    if (!force && !config.autoBroadcastEnabled) {
        return { skipped: true, reason: 'Auto-broadcast sedang dinonaktifkan' };
    }

    const botState = getBotState();
    if (botState.status !== 'connected') {
        return { skipped: true, reason: 'WhatsApp belum terhubung (status: ' + botState.status + ')' };
    }

    const targetJids = Array.isArray(config.targetGroupJids) && config.targetGroupJids.length > 0
        ? config.targetGroupJids
        : config.targetGroupJid
        ? [config.targetGroupJid]
        : [];

    if (targetJids.length === 0) {
        return { skipped: true, reason: 'Grup WhatsApp tujuan belum dipilih' };
    }

    const agendas = await getAgendas();
    let finalMessage = '';

    if (agendas.length > 0) {
        finalMessage = formatOfficialAgenda(agendas);
    } else {
        finalMessage =
            `Agenda Bidang Aptika \n` +
            `${new Date().toLocaleDateString('id-ID', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'Asia/Jakarta',
            })}\n\n` +
            `1.\t(Belum ada agenda kegiatan khusus tercatat hari ini)\n\n` +
            `#Aptika, Maju Kolaborasi Hebat 💪`;
    }

    if (config.includeSystemSummary) {
        try {
            const stats = await getSystemStatsSummary();
            const c = stats.counts;
            finalMessage +=
                `\n\n━━━━━━━━━━━━━━━━━━━━\n` +
                `📊 *REKAP HARIAN APTIKA TOOLS*\n` +
                `• Peserta Magang Aktif: *${c.magangAktif}* / ${c.magangTotal} orang\n` +
                `• Tugas Digital Aktif: *${c.tugasTotal}* tugas\n` +
                `• Nota Dinas & Surat: *${c.notaDinasTotal}* dokumen\n` +
                `• Permohonan Perubahan TI: *${c.perubahanItTotal}* RFC\n` +
                `• Total Aset TI Terdata: *${c.asetTotal}* unit`;
        } catch (err) {
            console.warn('[waCron] Gagal memuat ringkasan tambahan:', err.message);
        }
    }

    for (const jid of targetJids) {
        await sendSafeMessage(jid, finalMessage);
    }
    const updatedAgendas = await markAgendasSent();
    console.log(`✅ [waCron] Auto-broadcast agenda berhasil dikirim ke ${targetJids.length} grup: ${targetJids.join(', ')}`);

    return {
        success: true,
        targetJids,
        sentCount: targetJids.length,
        preview: finalMessage,
        agendas: updatedAgendas,
    };
}

function initScheduledJobs() {
    // Cek setiap menit apakah waktu di Jakarta sesuai dengan cronTime yang diatur di Dashboard (default 07:00)
    cron.schedule(
        '* * * * *',
        async () => {
            try {
                const config = getScheduleConfig();
                if (!config.autoBroadcastEnabled) return;

                const nowJakarta = new Date().toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                    timeZone: 'Asia/Jakarta',
                }).replace('.', ':');

                const todayKey =
                    new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' }) +
                    ' ' +
                    nowJakarta;

                if (nowJakarta === (config.cronTime || '07:00') && lastTriggeredMinute !== todayKey) {
                    lastTriggeredMinute = todayKey;
                    console.log(`⏰ [waCron] Menjalankan jadwal auto-broadcast pukul ${nowJakarta} WIB...`);
                    await executeScheduledBroadcast(false);
                }
            } catch (error) {
                console.error('[waCron] Gagal menjalankan jadwal otomatis:', error.message);
            }
        },
        { timezone: 'Asia/Jakarta' }
    );
}

module.exports = {
    initScheduledJobs,
    executeScheduledBroadcast,
};
