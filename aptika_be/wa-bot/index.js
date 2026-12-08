const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { connectToWhatsApp, sendSafeMessage, getBotState, getSockInstance, resetAndReconnectWhatsApp } = require('./waService');
const {
    handleIncomingMessage,
    getAiConfig,
    setAiConfig,
    getScheduleConfig,
    setScheduleConfig,
    setGroupBotMode,
    getAutomations,
    addAutomation,
    deleteAutomation,
    getAgendas,
    addAgenda,
    deleteAgenda,
    markAgendasSent,
    formatOfficialAgenda,
    getIndonesianDateLabel,
} = require('./waHandler');
const scheduleService = require('./scheduleService');
const { initScheduledJobs, executeScheduledBroadcast } = require('./waCron');
const { getSystemStatsSummary } = require('./aiService');

const app = express();
app.use(cors());
app.use(express.json());

// 0. Dashboard mandiri WA Bot (terpisah dari Aptika Tools), disajikan langsung oleh server bot.
//    Login memakai akun admin Aptika melalui proxy ke API Laravel.
const LARAVEL_API_BASE = (process.env.LARAVEL_API_URL || 'http://127.0.0.1:8000/api').replace(/\/$/, '');

app.post('/api/dashboard/login', async (req, res) => {
    try {
        const { email, password } = req.body || {};
        if (!email || !password) {
            return res.status(400).json({ success: false, error: 'Email dan kata sandi wajib diisi.' });
        }
        const upstream = await fetch(`${LARAVEL_API_BASE}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ email, password }),
        });
        const data = await upstream.json().catch(() => ({}));
        const token = data.access_token || data.token;
        if (!upstream.ok || !token) {
            const wrongCredentials = [401, 422].includes(upstream.status);
            return res.status(401).json({
                success: false,
                error: wrongCredentials ? 'Email atau kata sandi salah.' : (data.message || 'Login gagal. Coba lagi.'),
            });
        }
        if (data.user?.role !== 'admin') {
            return res.status(403).json({ success: false, error: 'Konsol ini hanya untuk akun admin.' });
        }
        res.json({ success: true, token, user: data.user });
    } catch (err) {
        res.status(502).json({ success: false, error: 'Server Aptika tidak dapat dihubungi.' });
    }
});

app.get('/api/dashboard/me', async (req, res) => {
    try {
        const auth = req.headers.authorization || '';
        if (!auth.startsWith('Bearer ')) return res.status(401).json({ success: false });
        const upstream = await fetch(`${LARAVEL_API_BASE}/me`, {
            headers: { Authorization: auth, Accept: 'application/json' },
        });
        if (!upstream.ok) return res.status(401).json({ success: false });
        const data = await upstream.json().catch(() => ({}));
        const user = data.user || data.data || data;
        if (user?.role !== 'admin') return res.status(403).json({ success: false });
        res.json({ success: true, user });
    } catch (err) {
        res.status(502).json({ success: false });
    }
});

// Middleware: hanya admin konsol yang sudah login (token Laravel ber-role admin) yang boleh lewat.
// Hasil pengecekan token disimpan sebentar agar tidak memanggil Laravel di setiap permintaan.
const adminTokenCache = new Map();
const ADMIN_TOKEN_CACHE_MS = 60 * 1000;
async function requireDashboardAdmin(req, res, next) {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, error: 'Silakan masuk ke konsol terlebih dahulu.' });
    }
    const cached = adminTokenCache.get(auth);
    if (cached && cached.expiresAt > Date.now()) {
        req.dashboardUser = cached.user;
        return next();
    }
    try {
        const upstream = await fetch(`${LARAVEL_API_BASE}/me`, {
            headers: { Authorization: auth, Accept: 'application/json' },
        });
        if (!upstream.ok) {
            return res.status(401).json({ success: false, error: 'Sesi konsol berakhir. Silakan masuk kembali.' });
        }
        const data = await upstream.json().catch(() => ({}));
        const user = data.user || data.data || data;
        if (user?.role !== 'admin') {
            return res.status(403).json({ success: false, error: 'Hanya admin yang dapat mengelola nomor akses.' });
        }
        adminTokenCache.set(auth, { user, expiresAt: Date.now() + ADMIN_TOKEN_CACHE_MS });
        req.dashboardUser = user;
        next();
    } catch {
        res.status(502).json({ success: false, error: 'Server Aptika tidak dapat dihubungi untuk memeriksa sesi.' });
    }
}

// Nomor WhatsApp yang boleh menambah, mengubah, dan menghapus jadwal lewat bot
const authorizedNumbers = require('./authorizedNumbers');
function sendAuthorizedNumberError(res, err) {
    if (err instanceof authorizedNumbers.ValidationError) {
        return res.status(err.status).json({ success: false, error: err.message });
    }
    console.error('[Nomor Akses WA Error]:', err.message);
    res.status(500).json({ success: false, error: 'Gagal memproses data nomor akses.' });
}

app.get('/api/wa/authorized-numbers', requireDashboardAdmin, async (req, res) => {
    try {
        res.json({ success: true, numbers: await authorizedNumbers.listAuthorizedNumbers() });
    } catch (err) {
        sendAuthorizedNumberError(res, err);
    }
});

app.post('/api/wa/authorized-numbers', requireDashboardAdmin, async (req, res) => {
    try {
        const { phone, name, role } = req.body || {};
        const created = await authorizedNumbers.addAuthorizedNumber({ phone, name, role });
        console.log(`[Nomor Akses WA] ${req.dashboardUser?.email || 'admin'} menambahkan ${created.phone} (${created.role})`);
        res.status(201).json({ success: true, number: created });
    } catch (err) {
        sendAuthorizedNumberError(res, err);
    }
});

app.patch('/api/wa/authorized-numbers/:id', requireDashboardAdmin, async (req, res) => {
    try {
        const { name, role, isActive } = req.body || {};
        const updated = await authorizedNumbers.updateAuthorizedNumber(Number(req.params.id), { name, role, isActive });
        console.log(`[Nomor Akses WA] ${req.dashboardUser?.email || 'admin'} mengubah ${updated.phone}`);
        res.json({ success: true, number: updated });
    } catch (err) {
        sendAuthorizedNumberError(res, err);
    }
});

app.delete('/api/wa/authorized-numbers/:id', requireDashboardAdmin, async (req, res) => {
    try {
        await authorizedNumbers.deleteAuthorizedNumber(Number(req.params.id));
        console.log(`[Nomor Akses WA] ${req.dashboardUser?.email || 'admin'} menghapus nomor id=${req.params.id}`);
        res.json({ success: true });
    } catch (err) {
        sendAuthorizedNumberError(res, err);
    }
});

// no-cache: browser wajib mengecek versi terbaru setiap kali konsol dibuka, supaya
// perbaikan pada dashboard langsung terpakai tanpa perlu hard refresh.
app.use(express.static(path.join(__dirname, 'dashboard'), {
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

// 1. Status Koneksi, QR Code, Log, Konfigurasi AI, dan Jadwal Cron
app.get('/api/wa/status', async (req, res) => {
    const aiConfig = getAiConfig();
    const scheduleConfig = getScheduleConfig();
    const agendas = await getAgendas().catch(() => []);
    const automations = getAutomations();
    res.json({
        ...getBotState(),
        aiEnabled: aiConfig.enabled,
        aiTone: aiConfig.tone,
        aiEngine: process.env.GEMINI_API_KEY
            ? 'Gemini 3.8 Flash + Aptika DB Context'
            : 'Aptika Smart Contextual AI Engine (Real-Time DB)',
        scheduleConfig,
        counts: {
            agendas: agendas.length,
            automations: automations.length,
        },
    });
});

// 1b. Ringkasan Statistik Seluruh Modul Aptika Tools (untuk Dashboard WA Bot & Floating Widget)
app.get('/api/wa/system-stats', async (req, res) => {
    try {
        const stats = await getSystemStatsSummary();
        res.json({
            success: true,
            ...stats,
        });
    } catch (err) {
        res.status(500).json({
            success: false,
            error: err.message,
        });
    }
});

// 2. Pengaturan Smart Chat AI (ON/OFF & Gaya Bahasa Ramah/Formal)
app.post('/api/wa/ai-config', (req, res) => {
    const updated = setAiConfig(req.body || {});
    res.json({ success: true, aiConfig: updated });
});

app.post('/api/wa/toggle-ai', (req, res) => {
    const { enabled } = req.body;
    const current = getAiConfig();
    const updated = setAiConfig({ enabled: typeof enabled === 'boolean' ? enabled : !current.enabled });
    res.json({ success: true, aiEnabled: updated.enabled, aiTone: updated.tone });
});

// 2b. Pengaturan Konfigurasi Scheduling / Cron Auto-Broadcast
app.get('/api/wa/schedule-config', (req, res) => {
    res.json({ success: true, scheduleConfig: getScheduleConfig() });
});

app.post('/api/wa/schedule-config', (req, res) => {
    const updated = setScheduleConfig(req.body || {});
    res.json({ success: true, scheduleConfig: updated });
});

app.post('/api/wa/group-mode', (req, res) => {
    const { mode } = req.body || {};
    if (!['on', 'silent', 'off'].includes(mode)) {
        return res.status(400).json({ success: false, error: 'Mode harus on, silent, atau off.' });
    }
    res.json({ success: true, mode: setGroupBotMode(mode) });
});

app.get('/api/wa/activity-logs', async (req, res) => {
    try {
        const activityLogs = await scheduleService.getScheduleActivityLogs(req.query.limit);
        res.json({ success: true, activityLogs });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/wa/activity-logs/:id/restore', async (req, res) => {
    try {
        const result = await scheduleService.restoreScheduleFromActivity(req.params.id, {
            phone: req.body?.actorPhone,
            name: req.body?.actorName || 'Admin WA Bot',
            source: 'Dashboard WA Bot',
        });
        if (!result.restored) {
            return res.status(409).json({ success: false, error: result.error });
        }
        res.json({ success: true, schedule: result.schedule });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/wa/activity-logs/:id', async (req, res) => {
    try {
        const result = await scheduleService.deleteScheduleActivityLog(req.params.id);
        if (!result.deleted) {
            return res.status(404).json({ success: false, error: result.error });
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/wa/schedule-trigger', async (req, res) => {
    try {
        const result = await executeScheduledBroadcast(true);
        if (result.skipped) {
            return res.status(400).json({ success: false, error: result.reason });
        }
        res.json(result);
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 3. Automation (Jawaban Manual) CRUD
app.get('/api/wa/automations', (req, res) => {
    res.json({ success: true, automations: getAutomations() });
});

app.post('/api/wa/automations', (req, res) => {
    const { keyword, reply } = req.body;
    if (!keyword || !reply) return res.status(400).json({ error: 'Kata kunci dan balasan wajib diisi' });
    const created = addAutomation(keyword, reply);
    res.json({ success: true, item: created, automations: getAutomations() });
});

app.delete('/api/wa/automations/:id', (req, res) => {
    const automations = deleteAutomation(req.params.id);
    res.json({ success: true, automations });
});

// 4. Agenda & Scheduling Posting Automation (Satu Sumber Data: Tabel `schedules` MySQL)
app.get('/api/wa/agendas', async (req, res) => {
    try {
        const agendas = await getAgendas(req.query || {});
        res.json({
            success: true,
            agendas,
            defaultDateLabel: getIndonesianDateLabel(0),
            preview: agendas.length > 0 ? formatOfficialAgenda(agendas) : '',
            scheduleConfig: getScheduleConfig(),
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/wa/agendas', async (req, res) => {
    try {
        const { waktu, kegiatan, lokasi, peserta, content, sender, source, scheduleFor, date, start_time, end_time } = req.body;
        if (!kegiatan && !content) {
            return res.status(400).json({ error: 'Nama kegiatan wajib diisi' });
        }
        const created = await addAgenda({
            waktu,
            kegiatan: kegiatan || content,
            lokasi,
            peserta,
            date,
            start_time,
            end_time,
            sender: sender || 'Admin Web',
            source: source || 'Web Dashboard',
            scheduleFor,
            created_by_phone: req.body.created_by_phone,
            actor_name: sender || 'Admin Web',
        });
        const agendas = await getAgendas();
        res.json({
            success: true,
            item: created,
            agendas,
            preview: formatOfficialAgenda(agendas),
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/wa/agendas/:id', async (req, res) => {
    try {
        const agendas = await deleteAgenda(req.params.id, {
            phone: req.body?.actorPhone,
            name: req.body?.actorName || 'Admin WA Bot',
            source: 'Dashboard WA Bot',
        });
        res.json({
            success: true,
            agendas,
            preview: agendas.length > 0 ? formatOfficialAgenda(agendas) : '',
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/wa/agendas/broadcast', async (req, res) => {
    try {
        const { target, targets, dateLabel } = req.body;
        const targetList = Array.isArray(targets) && targets.length > 0
            ? targets.map((t) => String(t).trim()).filter(Boolean)
            : target
                ? [String(target).trim()]
                : [];

        if (targetList.length === 0) {
            return res.status(400).json({ error: 'Pilih minimal 1 grup tujuan terlebih dahulu' });
        }

        const agendas = await getAgendas();
        if (agendas.length === 0) {
            return res.status(400).json({ error: 'Belum ada agenda tersimpan untuk dibagikan' });
        }

        // Simpan juga daftar grup tujuan ini ke scheduleConfig agar cron otomatis memakai grup pilihan terakhir
        setScheduleConfig({ targetGroupJids: targetList, targetGroupJid: targetList[0] });

        const formattedMessage = formatOfficialAgenda(agendas, dateLabel);
        for (const jid of targetList) {
            await sendSafeMessage(jid, formattedMessage);
        }
        const updatedAgendas = await markAgendasSent();

        res.json({
            success: true,
            sentCount: targetList.length,
            message: `Agenda Bidang Aptika berhasil dikirim ke ${targetList.length} grup WhatsApp!`,
            preview: formattedMessage,
            agendas: updatedAgendas,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 5. Kirim Pesan Personal (One-by-One) / Broadcast ke Banyak Grup WA Sekaligus
app.post('/api/wa/send', async (req, res) => {
    try {
        const { target, targets, message } = req.body;
        const rawList = Array.isArray(targets) && targets.length > 0
            ? targets.map((t) => String(t).trim()).filter(Boolean)
            : target
                ? [String(target).trim()]
                : [];

        if (rawList.length === 0 || !message) {
            return res.status(400).json({ error: 'Target dan pesan wajib diisi' });
        }

        const normalizedTargets = rawList.map((item) => {
            if (!item.includes('@')) {
                let clean = item.replace(/[^0-9]/g, '');
                if (clean.startsWith('0')) clean = '62' + clean.slice(1);
                return `${clean}@s.whatsapp.net`;
            }
            return item;
        });

        for (const jid of normalizedTargets) {
            await sendSafeMessage(jid, message);
        }

        res.json({
            success: true,
            sentCount: normalizedTargets.length,
            message:
                normalizedTargets.length > 1
                    ? `Pesan berhasil dikirim ke ${normalizedTargets.length} grup/tujuan!`
                    : 'Pesan berhasil dikirim!',
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 6. Web Chat (Tanya Bot & Tes /tambahagenda maupun !jadwal dari Dashboard Mandiri, Floating Widget, atau Simulasi Grup)
app.post('/api/wa/web-chat', async (req, res) => {
    try {
        const { text, message, pushName, sender, participant, mentionedJid, quotedParticipant, contextModule, source } = req.body;
        const incomingText = text || message || '';
        let botReply =
            'Maaf, kata kunci belum dikenali. Coba ketik: *menu*, */jadwal list*, *ringkasan sistem*, *agenda hari ini*, *info magang*, *daftar aset*, *info pegawai*, *info surat*, atau */tambahagenda [detail]*.';

        const fakeMsg = {
            key: {
                remoteJid: sender || (source === 'floating-widget' ? 'floating-widget@aptika' : 'web-dashboard@aptika'),
                participant: participant || undefined,
            },
            pushName: pushName || 'Admin Aptika',
            contextModule: contextModule || '',
            message: {
                conversation: incomingText,
                extendedTextMessage:
                    mentionedJid || quotedParticipant
                        ? {
                            text: incomingText,
                            contextInfo: {
                                mentionedJid: Array.isArray(mentionedJid) ? mentionedJid : [],
                                participant: quotedParticipant || '',
                            },
                        }
                        : undefined,
            },
        };

        await handleIncomingMessage(fakeMsg, async (jid, replyText) => {
            botReply = replyText;
        });

        res.json({ reply: botReply, aiConfig: getAiConfig() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 7. Logout Sesi WhatsApp & Generate QR Baru Tanpa Mematikan Server
app.post('/api/wa/logout', async (req, res) => {
    try {
        const authPath = path.join(__dirname, 'auth_info_baileys');
        if (fs.existsSync(authPath)) {
            fs.rmSync(authPath, { recursive: true, force: true });
        }
        await resetAndReconnectWhatsApp(handleIncomingMessage);
        res.json({ success: true, message: 'Sesi WhatsApp berhasil diputus. Menyiapkan QR Code baru...' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 8. Daftar Grup WhatsApp (Diurutkan A-Z, Hanya Dikembalikan Saat Status Connected)
app.get('/api/wa/groups', async (req, res) => {
    try {
        const sock = getSockInstance();
        const botState = getBotState();
        if (!sock || botState.status !== 'connected') {
            return res.json({ success: true, groups: [] });
        }

        const groupsObj = await sock.groupFetchAllParticipating();
        const groups = Object.values(groupsObj)
            .map((g) => ({
                id: g.id,
                subject: g.subject || 'Grup Tanpa Nama',
                size: Array.isArray(g.participants) ? g.participants.length : undefined,
            }))
            .sort((a, b) => a.subject.localeCompare(b.subject, 'id'));
        res.json({ success: true, groups });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

const PORT = process.env.PORT || 3005;
app.listen(PORT, () => {
    console.log(`🚀 API Server WA-Bot & Smart AI aktif di http://localhost:${PORT}`);
    console.log('Menjalankan Layanan WhatsApp Bot Aptika Tools...');
    connectToWhatsApp(handleIncomingMessage);
    initScheduledJobs();
});
