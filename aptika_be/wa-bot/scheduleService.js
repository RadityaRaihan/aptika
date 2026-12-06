const fs = require('fs');
const path = require('path');
const db = require('./db');
const { callGeminiWithGrounding } = require('./aiService');

const AGENDA_JSON_FILE = path.join(__dirname, 'data_agendas.json');

let geminiClient = null;
try {
    if (process.env.GEMINI_API_KEY) {
        const { GoogleGenAI } = require('@google/genai');
        geminiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    }
} catch (err) {
    console.warn('[scheduleService] Gemini init dilewati, menggunakan parser lokal:', err.message);
}

let tableEnsured = false;

/**
 * Helper: Format tanggal YYYY-MM-DD di zona waktu Asia/Jakarta
 */
function getJakartaDateStr(offsetDays = 0, baseDate = null) {
    const now = baseDate ? new Date(baseDate) : new Date();
    const jakartaStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }); // YYYY-MM-DD
    const [y, m, d] = jakartaStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
    return dt.toISOString().slice(0, 10);
}

/**
 * Helper: Format label tanggal Bahasa Indonesia dari YYYY-MM-DD (contoh: "Rabu, 25 November 2026")
 */
function formatIndoDateFromYmd(ymdStr) {
    if (!ymdStr) return '';
    const [y, m, d] = String(ymdStr).slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return String(ymdStr);
    const dt = new Date(Date.UTC(y, m - 1, d, 5, 0, 0));
    return dt.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    });
}

/**
 * Helper: Konversi string waktu (misal "Pk. 08.30 - 10.00 WIB" atau "13.00 - Selesai")
 * menjadi { startTime: "08:30:00", endTime: "10:00:00" | null, waktuLabel: "Pk. 08.30 - 10.00 WIB" }
 */
function parseWaktuToTimes(waktuStr = '') {
    const clean = String(waktuStr || 'Pk. 09.00 - Selesai').trim();
    const match = clean.match(/(\d{1,2})[.:](\d{2})(?:\s*[-–s/d]+\s*(\d{1,2})[.:](\d{2}))?/i);
    let startTime = '09:00:00';
    let endTime = null;

    if (match) {
        const sh = String(match[1]).padStart(2, '0');
        const sm = String(match[2]).padStart(2, '0');
        startTime = `${sh}:${sm}:00`;
        if (match[3] && match[4]) {
            const eh = String(match[3]).padStart(2, '0');
            const em = String(match[4]).padStart(2, '0');
            endTime = `${eh}:${em}:00`;
        }
    }

    const normalizedLabel = clean.toLowerCase().startsWith('pk') ? clean : `Pk. ${clean}`;
    return { startTime, endTime, waktuLabel: normalizedLabel };
}

/**
 * Pastikan tabel `schedules` tersedia di MySQL, impor data lama dari data_agendas.json
 * (tanpa menghapus file JSON), dan isi data contoh jika hari ini belum ada jadwal.
 */
async function ensureSchedulesTableAndSeed() {
    if (tableEnsured) return;
    try {
        await db.query(`
            CREATE TABLE IF NOT EXISTS schedules (
                id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                date DATE NOT NULL,
                start_time TIME NOT NULL,
                end_time TIME NULL,
                waktu_label VARCHAR(255) NULL,
                location TEXT NULL,
                participants VARCHAR(255) NULL DEFAULT 'Tim Aptika',
                description TEXT NULL,
                sender VARCHAR(255) NULL DEFAULT 'Admin Web',
                source VARCHAR(255) NULL DEFAULT 'Web Dashboard',
                schedule_for VARCHAR(255) NULL DEFAULT 'Besok 07:00 WIB',
                status VARCHAR(255) NOT NULL DEFAULT 'Terjadwal',
                created_by_phone VARCHAR(64) NULL,
                deleted_at TIMESTAMP NULL,
                deleted_by_phone VARCHAR(64) NULL,
                created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_schedules_date (date),
                INDEX idx_schedules_start_time (start_time)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `);

        const [deletedAtColumn] = await db.query("SHOW COLUMNS FROM schedules LIKE 'deleted_at'");
        if (deletedAtColumn.length === 0) {
            await db.query('ALTER TABLE schedules ADD COLUMN deleted_at TIMESTAMP NULL');
        }
        const [deletedByColumn] = await db.query("SHOW COLUMNS FROM schedules LIKE 'deleted_by_phone'");
        if (deletedByColumn.length === 0) {
            await db.query('ALTER TABLE schedules ADD COLUMN deleted_by_phone VARCHAR(64) NULL');
        }
        await db.query(`
            CREATE TABLE IF NOT EXISTS wa_schedule_activity_logs (
                id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                schedule_id BIGINT UNSIGNED NULL,
                action VARCHAR(24) NOT NULL,
                actor_phone VARCHAR(64) NULL,
                actor_name VARCHAR(120) NULL,
                source VARCHAR(120) NULL,
                before_data JSON NULL,
                after_data JSON NULL,
                restored_at TIMESTAMP NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_wa_schedule_activity_created (created_at),
                INDEX idx_wa_schedule_activity_schedule (schedule_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `);

        const today = getJakartaDateStr(0);
        const tomorrow = getJakartaDateStr(1);
        const dayAfter = getJakartaDateStr(2);

        // 1. Impor data lama dari data_agendas.json jika ada (file JSON lama TIDAK dihapus)
        if (fs.existsSync(AGENDA_JSON_FILE)) {
            try {
                const raw = fs.readFileSync(AGENDA_JSON_FILE, 'utf-8');
                const jsonItems = JSON.parse(raw);
                if (Array.isArray(jsonItems) && jsonItems.length > 0) {
                    for (const item of jsonItems) {
                        const title = String(item.kegiatan || item.content || '').trim();
                        if (!title) continue;
                        const { startTime, endTime, waktuLabel } = parseWaktuToTimes(item.waktu);
                        const itemDate = item.date || today;

                        const [existing] = await db.query(
                            'SELECT id FROM schedules WHERE title = ? AND date = ? AND start_time = ? LIMIT 1',
                            [title, itemDate, startTime]
                        );
                        if (existing.length === 0) {
                            await db.query(
                                `INSERT INTO schedules (title, date, start_time, end_time, waktu_label, location, participants, sender, source, schedule_for, status)
                                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                                [
                                    title,
                                    itemDate,
                                    startTime,
                                    endTime,
                                    waktuLabel,
                                    item.lokasi || '',
                                    item.peserta || 'Tim Aptika',
                                    item.sender || 'Impor JSON',
                                    item.source || 'JSON Import',
                                    item.scheduleFor || 'Besok 07:00 WIB',
                                    item.status || 'Terjadwal',
                                ]
                            );
                        }
                    }
                }
            } catch (jsonErr) {
                console.warn('[scheduleService] Gagal membaca data_agendas.json:', jsonErr.message);
            }
        }

        // 2. Jika belum ada jadwal sama sekali untuk hari ini, seed jadwal contoh terurut waktu
        const [todayCountRows] = await db.query('SELECT COUNT(*) as total FROM schedules WHERE date = ?', [today]);
        if ((todayCountRows[0]?.total || 0) === 0) {
            const sampleRows = [
                [
                    'Apel Pagi & Briefing Kinerja Bidang Aptika',
                    today,
                    '08:00:00',
                    '09:00:00',
                    'Pk. 08.00 - 09.00 WIB',
                    'Lokasi : Halaman & RR Bidang Aptika',
                    'Seluruh Pegawai Bidang Aptika',
                    'Kepala Bidang Aptika',
                    'Database Seeder',
                ],
                [
                    'Desk Evaluasi & Integrasi Aplikasi Layanan Perangkat Daerah',
                    today,
                    '10:00:00',
                    '11:30:00',
                    'Pk. 10.00 - 11.30 WIB',
                    'Lokasi : Ruang Rapat Bidang Aptika Lt. 2',
                    'Tim Layanan dan Tim Interoperabilitas',
                    'Admin Aptika',
                    'Database Seeder',
                ],
                [
                    'Review Standar Keamanan Informasi (SMKI ISO 27001) & Hasil Pentest',
                    today,
                    '13:30:00',
                    '15:00:00',
                    'Pk. 13.30 - 15.00 WIB',
                    'Lokasi : Ruang Command Center Diskominfo Jabar',
                    'Tim Keamanan Informasi & Pengelolaan Aplikasi',
                    'Admin Aptika',
                    'Database Seeder',
                ],
                [
                    'Sinkronisasi Rekapitulasi Data IKI Report & Monitoring Magang',
                    today,
                    '15:30:00',
                    '16:30:00',
                    'Pk. 15.30 - 16.30 WIB',
                    'Lokasi : RR Bidang Aptika',
                    'Koordinator Tim & Mentor Magang',
                    'Admin Aptika',
                    'Database Seeder',
                ],
                [
                    'Rapat Koordinasi Replikasi Aplikasi Kabupaten/Kota se-Jawa Barat',
                    tomorrow,
                    '09:00:00',
                    '11:00:00',
                    'Pk. 09.00 - 11.00 WIB',
                    'Lokasi : Aula Diskominfo Provinsi Jawa Barat',
                    'Tim Rekayasa Aplikasi & Perwakilan Diskominfo Kab/Kota',
                    'Kepala Bidang Aptika',
                    'Database Seeder',
                ],
                [
                    'Pendampingan Teknis Permohonan Perubahan TI (RFC) Perangkat Daerah',
                    tomorrow,
                    '13:30:00',
                    '15:30:00',
                    'Pk. 13.30 - 15.30 WIB',
                    'Lokasi : RR Bidang Aptika',
                    'Tim Pengelolaan Aplikasi',
                    'Admin Aptika',
                    'Database Seeder',
                ],
                [
                    'Evaluasi Mingguan Proyek Manajemen Tugas Digital Aptika Tools',
                    dayAfter,
                    '09:30:00',
                    '11:00:00',
                    'Pk. 09.30 - 11.00 WIB',
                    'Lokasi : RR Bidang Aptika',
                    'Seluruh Ketua Tim Bidang Aptika',
                    'Kepala Bidang Aptika',
                    'Database Seeder',
                ],
            ];

            for (const row of sampleRows) {
                await db.query(
                    `INSERT INTO schedules (title, date, start_time, end_time, waktu_label, location, participants, sender, source, status)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Terjadwal')`,
                    row
                );
            }
            console.log(`✅ [scheduleService] Tabel schedules siap & diinisialisasi dengan jadwal contoh (${today}).`);
        }

        tableEnsured = true;
    } catch (err) {
        console.error('[scheduleService] Error ensureSchedulesTableAndSeed:', err.message);
    }
}

/**
 * Konversi baris MySQL `schedules` ke format objek yang dipakai Dashboard `/wa-bot` & Bot WA
 */
function mapRowToScheduleItem(row) {
    let dateYmd = '';
    if (row.date instanceof Date) {
        dateYmd = row.date.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    } else {
        dateYmd = String(row.date || '').slice(0, 10);
    }

    const startStr = String(row.start_time || '09:00:00').slice(0, 5);
    const endStr = row.end_time ? String(row.end_time).slice(0, 5) : null;
    const waktuLabel =
        row.waktu_label ||
        `Pk. ${startStr.replace(':', '.')} - ${endStr ? endStr.replace(':', '.') + ' WIB' : 'Selesai'}`;

    return {
        id: row.id,
        title: row.title,
        kegiatan: row.title,
        date: dateYmd,
        start_time: startStr,
        end_time: endStr,
        waktu: waktuLabel,
        location: row.location || '',
        lokasi: row.location || '',
        participants: row.participants || 'Tim Aptika',
        peserta: row.participants || 'Tim Aptika',
        content: `${waktuLabel} - ${row.title}`,
        sender: row.sender || 'Admin Web',
        source: row.source || 'Database',
        scheduleFor: row.schedule_for || 'Besok 07:00 WIB',
        status: row.status || 'Terjadwal',
        createdAt: row.created_at
            ? new Date(row.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })
            : '',
    };
}

/**
 * Ambil daftar schedule aktif dari database MySQL (diurutkan berdasarkan date ASC, start_time ASC)
 */
async function getSchedulesFromDb(filters = {}) {
    await ensureSchedulesTableAndSeed();
    const { date, startDate, endDate } = filters;

    let sql = 'SELECT * FROM schedules WHERE deleted_at IS NULL';
    const params = [];

    if (date) {
        sql += ' AND date = ?';
        params.push(date);
    } else if (startDate && endDate) {
        sql += ' AND date BETWEEN ? AND ?';
        params.push(startDate, endDate);
    }

    sql += ' ORDER BY date ASC, start_time ASC, id ASC';

    const [rows] = await db.query(sql, params);
    return rows.map(mapRowToScheduleItem);
}

function parseActivityJson(value) {
    if (!value) return null;
    if (typeof value === 'object') return value;
    try {
        return JSON.parse(value);
    } catch (err) {
        console.error('[scheduleService] Gagal membaca snapshot activity log:', err.message);
        return null;
    }
}

async function recordScheduleActivity({ scheduleId, action, actorPhone, actorName, source, beforeData, afterData }) {
    await db.query(
        `INSERT INTO wa_schedule_activity_logs
            (schedule_id, action, actor_phone, actor_name, source, before_data, after_data)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            scheduleId || null,
            action,
            actorPhone || null,
            actorName || null,
            source || null,
            beforeData ? JSON.stringify(beforeData) : null,
            afterData ? JSON.stringify(afterData) : null,
        ]
    );
}

async function getScheduleActivityLogs(limit = 100) {
    await ensureSchedulesTableAndSeed();
    const safeLimit = Math.min(250, Math.max(1, Number.parseInt(limit, 10) || 100));
    const [rows] = await db.query(
        `SELECT id, schedule_id, action, actor_phone, actor_name, source,
                before_data, after_data, restored_at, created_at
         FROM wa_schedule_activity_logs
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
        [safeLimit]
    );
    return rows.map((row) => ({
        ...row,
        before_data: parseActivityJson(row.before_data),
        after_data: parseActivityJson(row.after_data),
    }));
}

async function restoreScheduleFromActivity(activityId, actor = {}) {
    await ensureSchedulesTableAndSeed();
    const [rows] = await db.query(
        `SELECT * FROM wa_schedule_activity_logs
         WHERE id = ? AND action = 'delete' AND restored_at IS NULL
         LIMIT 1`,
        [activityId]
    );
    const deletion = rows[0];
    if (!deletion) return { restored: false, error: 'Log penghapusan tidak ditemukan atau sudah dipulihkan.' };

    const [result] = await db.query(
        'UPDATE schedules SET deleted_at = NULL, deleted_by_phone = NULL WHERE id = ? AND deleted_at IS NOT NULL',
        [deletion.schedule_id]
    );
    if (result.affectedRows !== 1) {
        return { restored: false, error: 'Jadwal tidak ditemukan dalam status terhapus.' };
    }

    const [restoredRows] = await db.query('SELECT * FROM schedules WHERE id = ?', [deletion.schedule_id]);
    const restoredSchedule = restoredRows[0] ? mapRowToScheduleItem(restoredRows[0]) : null;
    await db.query('UPDATE wa_schedule_activity_logs SET restored_at = NOW() WHERE id = ?', [activityId]);
    await recordScheduleActivity({
        scheduleId: deletion.schedule_id,
        action: 'restore',
        actorPhone: actor.phone,
        actorName: actor.name || 'Admin WA Bot',
        source: actor.source || 'Dashboard WA Bot',
        beforeData: parseActivityJson(deletion.before_data),
        afterData: restoredSchedule,
    });
    return { restored: true, schedule: restoredSchedule };
}

async function deleteScheduleActivityLog(activityId) {
    await ensureSchedulesTableAndSeed();
    const id = Number(activityId);
    if (!Number.isSafeInteger(id) || id < 1) {
        return { deleted: false, reason: 'not_found', error: 'Catatan audit tidak ditemukan.' };
    }

    const [result] = await db.query(
        'DELETE FROM wa_schedule_activity_logs WHERE id = ?',
        [id]
    );
    if (result.affectedRows === 1) return { deleted: true };

    return { deleted: false, reason: 'not_found', error: 'Catatan audit tidak ditemukan.' };
}

/**
 * Tambah schedule baru ke tabel `schedules` MySQL
 */
async function addScheduleToDb({
    title,
    kegiatan,
    content,
    date,
    start_time,
    end_time,
    waktu,
    location,
    lokasi,
    participants,
    peserta,
    sender,
    source,
    scheduleFor,
    created_by_phone,
    actor_name,
}) {
    await ensureSchedulesTableAndSeed();

    const cleanTitle = String(title || kegiatan || content || '').trim();
    const targetDate = date || getJakartaDateStr(0);

    let startTime = '09:00:00';
    let endTime = null;
    let waktuLabel = '';

    if (start_time) {
        startTime = String(start_time).length === 5 ? `${start_time}:00` : String(start_time);
        endTime = end_time ? (String(end_time).length === 5 ? `${end_time}:00` : String(end_time)) : null;
        const sDot = startTime.slice(0, 5).replace(':', '.');
        const eDot = endTime ? endTime.slice(0, 5).replace(':', '.') + ' WIB' : 'Selesai';
        waktuLabel = waktu || `Pk. ${sDot} - ${eDot}`;
    } else {
        const parsed = parseWaktuToTimes(waktu || 'Pk. 09.00 - Selesai');
        startTime = parsed.startTime;
        endTime = parsed.endTime;
        waktuLabel = parsed.waktuLabel;
    }

    const cleanLocation = String(location ?? lokasi ?? '').trim();
    const cleanParticipants = String(participants ?? peserta ?? 'Tim Aptika')
        .replace(/^\(|\)$/g, '')
        .trim();

    const [result] = await db.query(
        `INSERT INTO schedules (title, date, start_time, end_time, waktu_label, location, participants, sender, source, schedule_for, status, created_by_phone)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Terjadwal', ?)`,
        [
            cleanTitle,
            targetDate,
            startTime,
            endTime,
            waktuLabel,
            cleanLocation,
            cleanParticipants || 'Tim Aptika',
            sender || 'Admin Web',
            source || 'Web Dashboard',
            scheduleFor || 'Besok 07:00 WIB',
            created_by_phone || null,
        ]
    );

    const [inserted] = await db.query('SELECT * FROM schedules WHERE id = ?', [result.insertId]);
    const created = inserted[0] ? mapRowToScheduleItem(inserted[0]) : null;
    await recordScheduleActivity({
        scheduleId: result.insertId,
        action: 'create',
        actorPhone: created_by_phone,
        actorName: actor_name || sender,
        source,
        afterData: created,
    });
    return created;
}

/**
 * Hapus schedule secara soft-delete dan catat aktivitas penghapusan
 */
async function deleteScheduleFromDb(id, actor = {}) {
    await ensureSchedulesTableAndSeed();
    const [rows] = await db.query('SELECT * FROM schedules WHERE id = ? AND deleted_at IS NULL', [id]);
    if (rows[0]) {
        const before = mapRowToScheduleItem(rows[0]);
        const [result] = await db.query(
            'UPDATE schedules SET deleted_at = NOW(), deleted_by_phone = ? WHERE id = ? AND deleted_at IS NULL',
            [actor.phone || null, id]
        );
        if (result.affectedRows === 1) {
            await recordScheduleActivity({
                scheduleId: id,
                action: 'delete',
                actorPhone: actor.phone,
                actorName: actor.name,
                source: actor.source || 'Command WA',
                beforeData: before,
            });
        }
    }
    return await getSchedulesFromDb();
}

/**
 * Tandai schedule sebagai 'Terkirim' setelah broadcast
 */
async function markSchedulesSentInDb(date = null) {
    await ensureSchedulesTableAndSeed();
    if (date) {
        await db.query("UPDATE schedules SET status = 'Terkirim' WHERE date = ? AND deleted_at IS NULL", [date]);
    } else {
        await db.query("UPDATE schedules SET status = 'Terkirim' WHERE deleted_at IS NULL");
    }
    return await getSchedulesFromDb();
}

// ============================================================================
// FITUR 2: PARSER INTENT & PARAMETER PERTANYAAN SCHEDULE (GEMINI + FALLBACK LOKAL)
// ============================================================================

const WORD_NUMBERS = {
    satu: 1,
    pertama: 1,
    kesatu: 1,
    dua: 2,
    kedua: 2,
    tiga: 3,
    ketiga: 3,
    empat: 4,
    keempat: 4,
    lima: 5,
    kelima: 5,
    enam: 6,
    keenam: 6,
    tujuh: 7,
    ketujuh: 7,
};

const MONTH_MAP = {
    januari: 1, jan: 1,
    februari: 2, feb: 2,
    maret: 3, mar: 3,
    april: 4, apr: 4,
    mei: 5,
    juni: 6, jun: 6,
    juli: 7, jul: 7,
    agustus: 8, agu: 8, agt: 8,
    september: 9, sep: 9, sept: 9,
    oktober: 10, okt: 10,
    november: 11, nov: 11,
    desember: 12, des: 12,
};

/**
 * Cek apakah pesan pengguna menanyakan jadwal/schedule/agenda
 */
function isLikelyScheduleQuestion(text = '') {
    const lower = String(text || '').trim().toLowerCase();
    if (!lower) return false;
    if (lower.startsWith('/tambahagenda') || lower.startsWith('!jadwal')) return false;

    const scheduleWords = /\b(jadwal|schedule|agenda|rapat|acara|kegiatan)\b/i;
    if (scheduleWords.test(lower)) return true;

    // Variasi bahasa sehari-hari seperti "besok ada apa", "hari ini ada apa", "lusa ada kegiatan apa"
    if (/\b(hari ini|besok|esok|lusa|minggu ini|pekan ini)\s+(ada\s+apa|ada\s+acara|ada\s+kegiatan|kosong\s+ga|sibuk\s+ga)/i.test(lower)) {
        return true;
    }

    return false;
}

/**
 * Parser deterministik lokal untuk mengekstrak:
 * - Rentang tanggal (startDate, endDate, periodLabel)
 * - Mode urutan/jumlah:
 *   * 'first_n'      -> misal "tampilkan 2 schedule pertama" / "3 jadwal teratas"
 *   * 'ordinal_only' -> misal "schedule kedua aja" / "jadwal ke-2" / "yang kedua aja"
 *   * 'last_n'       -> misal "jadwal terakhir" / "2 schedule terakhir"
 *   * 'all'          -> semua jadwal pada periode tersebut
 */
function extractScheduleIntentLocal(userText = '') {
    const lower = String(userText || '').trim().toLowerCase();
    const today = getJakartaDateStr(0);

    let startDate = today;
    let endDate = today;
    let periodLabel = `Hari Ini (${formatIndoDateFromYmd(today)})`;
    let isMultiDay = false;

    // 1. Deteksi Tanggal / Rentang Waktu
    const isoDateMatch = lower.match(/\b(202\d)-(\d{1,2})-(\d{1,2})\b/);
    const slashDateMatch = lower.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](202\d))?\b/);
    const namedMonthMatch = lower.match(/\b(?:tanggal\s+|tgl\s+)?(\d{1,2})\s+(januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|agustus|agu|agt|september|sep|sept|oktober|okt|november|nov|desember|des)(?:\s+(202\d))?\b/i);

    if (isoDateMatch) {
        const y = isoDateMatch[1];
        const m = String(isoDateMatch[2]).padStart(2, '0');
        const d = String(isoDateMatch[3]).padStart(2, '0');
        startDate = `${y}-${m}-${d}`;
        endDate = startDate;
        periodLabel = formatIndoDateFromYmd(startDate);
    } else if (namedMonthMatch) {
        const dayNum = String(namedMonthMatch[1]).padStart(2, '0');
        const monthNum = String(MONTH_MAP[namedMonthMatch[2].toLowerCase()] || 1).padStart(2, '0');
        const yearNum = namedMonthMatch[3] || today.slice(0, 4);
        startDate = `${yearNum}-${monthNum}-${dayNum}`;
        endDate = startDate;
        periodLabel = formatIndoDateFromYmd(startDate);
    } else if (slashDateMatch) {
        const dayNum = String(slashDateMatch[1]).padStart(2, '0');
        const monthNum = String(slashDateMatch[2]).padStart(2, '0');
        const yearNum = slashDateMatch[3] || today.slice(0, 4);
        startDate = `${yearNum}-${monthNum}-${dayNum}`;
        endDate = startDate;
        periodLabel = formatIndoDateFromYmd(startDate);
    } else if (/\b(lusa)\b/i.test(lower)) {
        startDate = getJakartaDateStr(2);
        endDate = startDate;
        periodLabel = `Lusa (${formatIndoDateFromYmd(startDate)})`;
    } else if (/\b(besok|esok)\b/i.test(lower)) {
        startDate = getJakartaDateStr(1);
        endDate = startDate;
        periodLabel = `Besok (${formatIndoDateFromYmd(startDate)})`;
    } else if (/\b(kemarin)\b/i.test(lower)) {
        startDate = getJakartaDateStr(-1);
        endDate = startDate;
        periodLabel = `Kemarin (${formatIndoDateFromYmd(startDate)})`;
    } else if (/\b(minggu depan|pekan depan)\b/i.test(lower)) {
        startDate = getJakartaDateStr(7);
        endDate = getJakartaDateStr(13);
        periodLabel = `Minggu Depan (${formatIndoDateFromYmd(startDate)} s/d ${formatIndoDateFromYmd(endDate)})`;
        isMultiDay = true;
    } else if (/\b(minggu ini|pekan ini|seminggu|7 hari)\b/i.test(lower)) {
        startDate = today;
        endDate = getJakartaDateStr(6);
        periodLabel = `Minggu Ini (${formatIndoDateFromYmd(startDate)} s/d ${formatIndoDateFromYmd(endDate)})`;
        isMultiDay = true;
    }

    // 2. Deteksi Jumlah & Urutan (Membedakan "2 pertama" vs "yang ke-2 saja")
    let selectionMode = 'all'; // 'all' | 'first_n' | 'ordinal_only' | 'last_n'
    let count = null;
    let ordinal = null;

    // Cek pola "N (schedule/jadwal/agenda) pertama/teratas/awal/pagi"
    // Contoh: "tampilkan 2 schedule pertama", "dua jadwal pertama", "3 agenda awal"
    const firstNMatch =
        lower.match(/\b(\d+|dua|tiga|empat|lima)\s+(?:jadwal|schedule|agenda|kegiatan|rapat|acara)?\s*(?:yang\s+)?(?:pertama|teratas|awal|paling\s+pagi|paling\s+awal)\b/i) ||
        lower.match(/\b(?:pertama|teratas|awal)\s+(\d+|dua|tiga|empat|lima)\s+(?:jadwal|schedule|agenda)\b/i);

    // Cek pola "N (schedule/jadwal/agenda) terakhir/paling akhir"
    const lastNMatch = lower.match(/\b(?:(\d+|dua|tiga)\s+)?(?:jadwal|schedule|agenda|kegiatan|rapat)?\s*(?:yang\s+)?(?:terakhir|paling\s+akhir|paling\s+sore)\b/i);

    // Cek pola urutan tunggal "schedule kedua aja", "jadwal ke-2", "agenda nomor 3", "yang kedua aja", "schedule pertama aja"
    const ordinalMatch =
        lower.match(/\b(?:jadwal|schedule|agenda|kegiatan|rapat|urutan|nomor|yang)\s+(?:ke[-\s]*(\d+)|nomor\s*(\d+)|(pertama|kesatu|kedua|ketiga|keempat|kelima|keenam|ketujuh))\b/i) ||
        lower.match(/\b(?:ke[-\s]*(\d+)|(pertama|kedua|ketiga|keempat|kelima))\s+(?:saja|aja|doang)\b/i);

    if (firstNMatch) {
        const rawNum = (firstNMatch[1] || '').toLowerCase();
        const parsedN = WORD_NUMBERS[rawNum] || parseInt(rawNum, 10);
        if (parsedN && parsedN > 1) {
            selectionMode = 'first_n';
            count = parsedN;
        } else if (parsedN === 1) {
            selectionMode = 'ordinal_only';
            ordinal = 1;
        }
    } else if (ordinalMatch) {
        const numFromDigit = ordinalMatch[1] || ordinalMatch[2];
        const numFromWord = (ordinalMatch[3] || ordinalMatch[2] || '').toLowerCase();
        const parsedOrd = numFromDigit ? parseInt(numFromDigit, 10) : WORD_NUMBERS[numFromWord];
        if (parsedOrd && parsedOrd >= 1) {
            selectionMode = 'ordinal_only';
            ordinal = parsedOrd;
        }
    } else if (lastNMatch && /\b(terakhir|paling\s+akhir)\b/i.test(lower)) {
        const rawNum = (lastNMatch[1] || '').toLowerCase();
        const parsedN = WORD_NUMBERS[rawNum] || parseInt(rawNum, 10) || 1;
        selectionMode = 'last_n';
        count = parsedN;
    } else {
        // Cek jika user minta "tampilkan 2 schedule hari ini" tanpa kata "pertama"
        const genericCountMatch = lower.match(/\b(?:tampilkan|lihat|kasih|minta|cek)\s+(\d+|dua|tiga|empat|lima)\s+(?:jadwal|schedule|agenda)\b/i);
        if (genericCountMatch) {
            const rawNum = genericCountMatch[1].toLowerCase();
            const parsedN = WORD_NUMBERS[rawNum] || parseInt(rawNum, 10);
            if (parsedN && parsedN >= 1) {
                selectionMode = 'first_n';
                count = parsedN;
            }
        }
    }

    return {
        isScheduleQuery: true,
        startDate,
        endDate,
        periodLabel,
        isMultiDay,
        selectionMode,
        count,
        ordinal,
    };
}

/**
 * Gunakan parser lokal yang cepat & deterministik terlebih dahulu;
 * Hanya panggil Gemini jika pesan tidak memiliki kata kunci urutan/tanggal yang jelas.
 */
async function parseScheduleIntent(userText = '') {
    const localIntent = extractScheduleIntentLocal(userText);
    return localIntent;
}

/**
 * Format 1 butir jadwal menjadi teks yang rapi
 */
function formatSingleScheduleItem(item, displayIndex, showDate = false) {
    const datePrefix = showDate ? `📅 *${formatIndoDateFromYmd(item.date)}*\n` : '';
    const locLine = item.lokasi
        ? `\n   📍 ${item.lokasi.replace(/^Lokasi\s*:\s*/i, '')}`
        : '';
    const picLine = item.peserta ? `\n   👥 Peserta: ${item.peserta}` : '';
    return `${datePrefix}*${displayIndex}. ${item.waktu}*\n   📌 *${item.kegiatan}*${locLine}${picLine}`;
}

/**
 * Jalankan query ke database berdasarkan hasil intent, rangkai dengan Gemini (strict DB context),
 * dan sediakan fallback format teks database jika Gemini error/rate-limit.
 */
async function answerScheduleQuery(userText, pushName = 'Rekan Aptika', tone = 'ramah', senderKey = 'default') {
    const intent = await parseScheduleIntent(userText);
    console.log('[Fitur 2 - Schedule Intent]', JSON.stringify(intent));

    const allMatching = await getSchedulesFromDb({
        startDate: intent.startDate,
        endDate: intent.endDate,
    });

    let selectedRows = allMatching;
    let selectionSummary = `Seluruh ${allMatching.length} jadwal untuk ${intent.periodLabel} (diurutkan dari waktu paling awal hingga akhir)`;
    let fallbackText = '';

    // 1. Jika tidak ada jadwal sama sekali pada tanggal/periode tersebut
    if (allMatching.length === 0) {
        selectedRows = [];
        selectionSummary = `TIDAK ADA JADWAL (0 jadwal) pada ${intent.periodLabel}`;
        fallbackText =
            `Halo *${pushName}*! 👋\n` +
            `Untuk *${intent.periodLabel}*, saat ini *belum ada jadwal/schedule* yang tercatat di database Aptika Tools. 😊`;
    } else if (intent.selectionMode === 'ordinal_only' && intent.ordinal) {
        // 2. Jika user meminta urutan tertentu saja (misal: "schedule kedua aja" -> ordinal_only)
        const targetIndex = intent.ordinal - 1;
        if (targetIndex < 0 || targetIndex >= allMatching.length) {
            selectedRows = allMatching;
            selectionSummary = `User meminta jadwal urutan ke-${intent.ordinal}, tetapi di database hanya ada ${allMatching.length} jadwal pada ${intent.periodLabel}`;
            fallbackText =
                `Halo *${pushName}*! Untuk *${intent.periodLabel}* hanya tercatat *${allMatching.length} jadwal* di database, jadi jadwal urutan ke-*${intent.ordinal}* belum ada nih. 🙏\n\n` +
                `Berikut ${allMatching.length} jadwal yang tersedia:\n\n` +
                allMatching
                    .map((item, idx) => formatSingleScheduleItem(item, idx + 1, intent.isMultiDay))
                    .join('\n\n');
        } else {
            const chosen = allMatching[targetIndex];
            selectedRows = [{ ...chosen, urutanKe: intent.ordinal }];
            selectionSummary = `HANYA menampilkan jadwal urutan ke-${intent.ordinal} (dari total ${allMatching.length} jadwal pada ${intent.periodLabel})`;
            fallbackText =
                `Halo *${pushName}*! 👋 Berikut *jadwal urutan ke-${intent.ordinal}* untuk *${intent.periodLabel}* (dari total ${allMatching.length} jadwal):\n\n` +
                formatSingleScheduleItem(chosen, intent.ordinal, intent.isMultiDay);
        }
    } else if (intent.selectionMode === 'first_n' && intent.count) {
        // 3. Jika user meminta N jadwal pertama (misal: "tampilkan 2 schedule pertama" -> first_n)
        const sliced = allMatching.slice(0, intent.count);
        selectedRows = sliced.map((item, idx) => ({ ...item, urutanKe: idx + 1 }));
        selectionSummary = `Menampilkan ${sliced.length} jadwal pertama (dari total ${allMatching.length} jadwal pada ${intent.periodLabel}) berurutan dari jam paling pagi`;
        const headerNote =
            allMatching.length > sliced.length
                ? `Menampilkan *${sliced.length} jadwal pertama* (dari total ${allMatching.length} jadwal)`
                : `Menampilkan seluruh *${sliced.length} jadwal*`;

        fallbackText =
            `Halo *${pushName}*! 👋 ${headerNote} untuk *${intent.periodLabel}* berurutan dari yang paling awal:\n\n` +
            sliced
                .map((item, idx) => formatSingleScheduleItem(item, idx + 1, intent.isMultiDay))
                .join('\n\n');
    } else if (intent.selectionMode === 'last_n' && intent.count) {
        // 4. Jika user meminta jadwal terakhir (last_n)
        const count = Math.min(intent.count, allMatching.length);
        const sliced = allMatching.slice(allMatching.length - count);
        const startNumber = allMatching.length - count + 1;
        selectedRows = sliced.map((item, idx) => ({ ...item, urutanKe: startNumber + idx }));
        selectionSummary = `Menampilkan ${count} jadwal terakhir (dari total ${allMatching.length} jadwal pada ${intent.periodLabel})`;
        const label =
            count === 1
                ? `*jadwal terakhir (urutan ke-${allMatching.length})*`
                : `*${count} jadwal terakhir*`;

        fallbackText =
            `Halo *${pushName}*! 👋 Berikut ${label} untuk *${intent.periodLabel}*:\n\n` +
            sliced
                .map((item, idx) => formatSingleScheduleItem(item, startNumber + idx, intent.isMultiDay))
                .join('\n\n');
    } else {
        // 5. Default ('all'): tampilkan semua schedule pada periode tersebut berurutan dari paling pagi ke paling akhir
        selectedRows = allMatching.map((item, idx) => ({ ...item, urutanKe: idx + 1 }));
        fallbackText =
            `Halo *${pushName}*! 👋 Berikut daftar lengkap *${allMatching.length} jadwal/schedule* untuk *${intent.periodLabel}* (berurutan dari waktu paling awal hingga akhir):\n\n` +
            allMatching
                .map((item, idx) => formatSingleScheduleItem(item, idx + 1, intent.isMultiDay))
                .join('\n\n');
    }

    // Kirim hasil query database yang sudah difilter & diurutkan ke Gemini agar dirangkai dengan bahasa natural
    const dbContextText = JSON.stringify(
        {
            periodeYangDitanyakan: intent.periodLabel,
            keteranganFilter: selectionSummary,
            totalJadwalDiDatabasePadaPeriodeIni: allMatching.length,
            daftarJadwalYangHarusDitampilkan: selectedRows.map((r) => ({
                urutan: r.urutanKe,
                tanggal: r.date,
                waktu: r.waktu,
                judulKegiatan: r.kegiatan,
                lokasi: r.lokasi,
                peserta: r.peserta,
            })),
        },
        null,
        2
    );

    const geminiReply = await callGeminiWithGrounding({
        pushName,
        userMessage: userText,
        dbContextText,
        tone,
        extraInstruction:
            'Tampilkan HANYA jadwal yang ada pada array "daftarJadwalYangHarusDitampilkan" dengan urutan yang persis sama, lengkap dengan ID jadwal ([ID: ...]), jam, judul kegiatan, lokasi, dan peserta. Jika array kosong (0 jadwal), sampaikan dengan santai bahwa belum ada jadwal di tanggal tersebut.',
        senderKey,
    });

    return geminiReply || fallbackText;
}

// ============================================================================
// FITUR 3: MANAJEMEN SCHEDULE LENGKAP VIA WHATSAPP (CREATE, READ/LIST, UPDATE, DELETE)
// + OTORISASI ROLE BACKEND LARAVEL & TABEL `wa_authorized_numbers` + KONFIRMASI DELETE
// ============================================================================

const LARAVEL_API_BASE = process.env.LARAVEL_API_URL || 'http://127.0.0.1:8000/api';
const AUTH_BAILEYS_DIR = path.join(__dirname, 'auth_info_baileys');

// Penyimpanan sementara konfirmasi hapus per pengirim (key: senderPhoneOrJid -> { scheduleId, item, expiresAt })
const pendingDeleteConfirmations = new Map();
const DELETE_CONFIRMATION_YES = new Set(['ya', 'y', 'yes', 'yakin', 'lanjut', 'hapus', 'ok']);
const DELETE_CONFIRMATION_NO = new Set(['batal', 'tidak', 'no', 'cancel', 'ga', 'gak']);

function isDeleteConfirmationReply(text = '') {
    const reply = String(text || '').trim().toLowerCase();
    return DELETE_CONFIRMATION_YES.has(reply) || DELETE_CONFIRMATION_NO.has(reply);
}

/**
 * Normalisasi nomor WA ke format 62xxx
 */
function normalizeWaPhone(rawJidOrPhone = '') {
    if (!rawJidOrPhone) return '';
    if (
        rawJidOrPhone.includes('web-dashboard@aptika') ||
        rawJidOrPhone.includes('floating-widget@aptika')
    ) {
        return '6280000000000';
    }
    const beforeAt = String(rawJidOrPhone).split('@')[0].split(':')[0];
    const digits = beforeAt.replace(/[^0-9]/g, '');
    if (!digits) return '';
    if (digits.startsWith('0')) return '62' + digits.slice(1);
    if (digits.startsWith('8')) return '62' + digits;
    return digits;
}

/**
 * Resolusi pengirim sebenarnya (mendukung personal chat, grup WA participant, dan @lid Baileys)
 */
function resolveActualSenderIdentity(msg) {
    const remoteJid = msg?.key?.remoteJid || '';
    const isGroup = remoteJid.endsWith('@g.us');
    const rawSenderJid = isGroup
        ? (msg?.connectedAccountCommand ? msg?.connectedAccountJid : '') || msg?.key?.participant || msg?.participant || remoteJid
        : remoteJid;

    let senderLid = '';
    let senderPhone = '';

    if (rawSenderJid.endsWith('@lid')) {
        senderLid = rawSenderJid.split('@')[0].split(':')[0];
        // Cek apakah ada file lid-mapping-<lid>_reverse.json di auth_info_baileys
        try {
            const reverseFile = path.join(AUTH_BAILEYS_DIR, `lid-mapping-${senderLid}_reverse.json`);
            if (fs.existsSync(reverseFile)) {
                const mappedPhone = JSON.parse(fs.readFileSync(reverseFile, 'utf-8'));
                if (mappedPhone) {
                    senderPhone = normalizeWaPhone(String(mappedPhone));
                }
            }
        } catch {}
    } else {
        senderPhone = normalizeWaPhone(rawSenderJid);
    }

    return {
        rawSenderJid,
        senderPhone: senderPhone || normalizeWaPhone(rawSenderJid),
        senderLid,
    };
}

/**
 * Pastikan tabel `wa_authorized_numbers` siap dan cek otorisasi pengirim
 * Pertama memanggil endpoint Laravel `/api/wa/check-role`, dengan fallback query langsung ke tabel `wa_authorized_numbers` MySQL
 */
async function verifySenderAuthorization(msg, botUser = null) {
    const { rawSenderJid, senderPhone, senderLid } = resolveActualSenderIdentity(msg);

    // 1. Jika yang mengirim adalah nomor Admin Bot yang sedang terhubung sendiri atau simulasi Web Dashboard
    if (
        rawSenderJid === 'web-dashboard@aptika' ||
        rawSenderJid === 'floating-widget@aptika' ||
        senderPhone === '6280000000000'
    ) {
        return { authorized: true, role: 'admin', phone: '6280000000000', name: 'Admin Aptika' };
    }

    if (botUser?.id) {
        const botPhone = normalizeWaPhone(botUser.id);
        const botLid = botUser.lid ? String(botUser.lid).split('@')[0].split(':')[0] : '';
        if ((botPhone && senderPhone === botPhone) || (botLid && senderLid === botLid)) {
            // Pastikan nomor bot sendiri terdaftar otomatis sebagai admin di wa_authorized_numbers
            try {
                await db.query(
                    `INSERT IGNORE INTO wa_authorized_numbers (phone, lid, name, role, is_active, created_at, updated_at)
                     VALUES (?, ?, ?, 'admin', 1, NOW(), NOW())`,
                    [botPhone || '6280000000001', botLid || null, botUser.name || 'Admin Bot WA']
                );
            } catch {}
            return { authorized: true, role: 'admin', phone: botPhone, name: botUser.name || 'Admin Bot WA' };
        }
    }

    // 2. Cek ke Backend Laravel POST /api/wa/check-role
    try {
        const res = await fetch(`${LARAVEL_API_BASE}/wa/check-role`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                sender_phone: senderPhone,
                sender_lid: senderLid,
            }),
        });
        const data = await res.json();
        if (typeof data.authorized === 'boolean') {
            return data;
        }
    } catch (apiErr) {
        console.warn('[Fitur 3 - Check Role API Fallback ke DB]:', apiErr.message);
    }

    // 3. Fallback: Query langsung ke tabel `wa_authorized_numbers` di MySQL
    try {
        const [rows] = await db.query(
            `SELECT * FROM wa_authorized_numbers
             WHERE is_active = 1
               AND role IN ('admin', 'koordinator')
               AND (phone = ? OR (lid IS NOT NULL AND lid != '' AND lid = ?))
             LIMIT 1`,
            [senderPhone, senderLid || '__NONE__']
        );
        if (rows.length > 0) {
            return {
                authorized: true,
                role: rows[0].role,
                phone: rows[0].phone,
                name: rows[0].name,
            };
        }
    } catch (dbErr) {
        console.error('[Fitur 3 - DB Auth Error]:', dbErr.message);
    }

    return {
        authorized: false,
        phone: senderPhone || senderLid || rawSenderJid,
        error:
            `⛔ *Akses Ditolak*\n` +
            `Maaf, nomor kamu (*${senderPhone || senderLid || 'Tidak dikenal'}*) belum terdaftar sebagai *Admin* atau *Koordinator* di tabel otorisasi WhatsApp Aptika Tools 🙏\n\n` +
            `Silakan hubungi Admin untuk mendaftarkan nomor kamu.`,
    };
}

/**
 * Helper: Parse input tanggal fleksibel ("hari ini", "besok", "lusa", "2026-11-26", "26-11-2026", "26 November 2026")
 */
function parseFlexibleDateInput(rawDateStr = '') {
    const clean = String(rawDateStr || '').trim().toLowerCase();
    if (!clean || clean === 'hari ini' || clean === 'sekarang' || clean === 'today') {
        return { valid: true, date: getJakartaDateStr(0) };
    }
    if (clean === 'besok' || clean === 'esok' || clean === 'tomorrow') {
        return { valid: true, date: getJakartaDateStr(1) };
    }
    if (clean === 'lusa') {
        return { valid: true, date: getJakartaDateStr(2) };
    }
    if (clean === 'kemarin') {
        return { valid: true, date: getJakartaDateStr(-1) };
    }

    // Format YYYY-MM-DD
    const ymdMatch = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (ymdMatch) {
        const y = parseInt(ymdMatch[1], 10);
        const m = parseInt(ymdMatch[2], 10);
        const d = parseInt(ymdMatch[3], 10);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            return {
                valid: true,
                date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
            };
        }
    }

    // Format DD-MM-YYYY atau DD/MM/YYYY
    const dmyMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})(?:[-/](\d{4}))?$/);
    if (dmyMatch) {
        const d = parseInt(dmyMatch[1], 10);
        const m = parseInt(dmyMatch[2], 10);
        const y = dmyMatch[3] ? parseInt(dmyMatch[3], 10) : parseInt(getJakartaDateStr(0).slice(0, 4), 10);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            return {
                valid: true,
                date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
            };
        }
    }

    // Format "26 November 2026"
    const namedMatch = clean.match(/^(\d{1,2})\s+([a-z]+)(?:\s+(\d{4}))?$/i);
    if (namedMatch && MONTH_MAP[namedMatch[2].toLowerCase()]) {
        const d = parseInt(namedMatch[1], 10);
        const m = MONTH_MAP[namedMatch[2].toLowerCase()];
        const y = namedMatch[3] ? parseInt(namedMatch[3], 10) : parseInt(getJakartaDateStr(0).slice(0, 4), 10);
        if (d >= 1 && d <= 31) {
            return {
                valid: true,
                date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
            };
        }
    }

    return {
        valid: false,
        error: `Format tanggal *"${rawDateStr}"* tidak valid. Gunakan format *YYYY-MM-DD* (contoh: *2026-11-26*), *DD-MM-YYYY* (*26-11-2026*), atau kata *hari ini* / *besok* / *lusa*.`,
    };
}

/**
 * Helper: Parse input jam ("09:00", "09.00", "9:30", "selesai")
 */
function parseFlexibleTimeInput(rawTimeStr = '', allowSelesai = false) {
    const clean = String(rawTimeStr || '')
        .trim()
        .toLowerCase()
        .replace(/\s*wib$/i, '')
        .replace(/^pk\.?\s*/i, '');

    if (!clean) {
        return { valid: false, error: 'Jam tidak boleh kosong.' };
    }

    if (allowSelesai && (clean === 'selesai' || clean === '-')) {
        return { valid: true, time: null, label: 'Selesai' };
    }

    const match = clean.match(/^(\d{1,2})[.:](\d{2})(?:[.:]\d{2})?$/);
    if (!match) {
        return {
            valid: false,
            error: `Format jam *"${rawTimeStr}"* tidak valid. Gunakan format *HH:MM* atau *HH.MM* (contoh: *09:00* atau *14.30*).`,
        };
    }

    const hh = parseInt(match[1], 10);
    const mm = parseInt(match[2], 10);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
        return {
            valid: false,
            error: `Jam *"${rawTimeStr}"* di luar rentang waktu (00:00 - 23:59).`,
        };
    }

    const paddedH = String(hh).padStart(2, '0');
    const paddedM = String(mm).padStart(2, '0');
    return {
        valid: true,
        time: `${paddedH}:${paddedM}:00`,
        short: `${paddedH}:${paddedM}`,
        dot: `${paddedH}.${paddedM}`,
    };
}

/**
 * Cek apakah ada jadwal lain di tanggal yang sama yang waktunya bertabrakan (bentrok)
 */
async function checkScheduleConflictInDb(dateYmd, startTime, endTime = null, excludeId = null) {
    await ensureSchedulesTableAndSeed();
    const [rows] = await db.query(
        'SELECT * FROM schedules WHERE date = ? AND deleted_at IS NULL ORDER BY start_time ASC',
        [dateYmd]
    );

    const toMinutes = (timeStr) => {
        if (!timeStr) return null;
        const [h, m] = String(timeStr).split(':').map(Number);
        return h * 60 + (m || 0);
    };

    const newStartMin = toMinutes(startTime);
    const newEndMin = endTime ? toMinutes(endTime) : newStartMin + 60;

    for (const row of rows) {
        if (excludeId && Number(row.id) === Number(excludeId)) continue;
        const rowStartMin = toMinutes(row.start_time);
        const rowEndMin = row.end_time ? toMinutes(row.end_time) : rowStartMin + 60;

        if (newStartMin < rowEndMin && newEndMin > rowStartMin) {
            return mapRowToScheduleItem(row);
        }
    }

    return null;
}

/**
 * Update schedule berdasarkan ID di tabel `schedules`
 */
async function updateScheduleInDb(id, updates = {}, actor = {}) {
    await ensureSchedulesTableAndSeed();
    const [existingRows] = await db.query(
        'SELECT * FROM schedules WHERE id = ? AND deleted_at IS NULL',
        [id]
    );
    if (existingRows.length === 0) return null;

    const current = mapRowToScheduleItem(existingRows[0]);
    const nextTitle = updates.title !== undefined ? updates.title : current.title;
    const nextDate = updates.date !== undefined ? updates.date : current.date;
    const nextStart = updates.start_time !== undefined ? updates.start_time : `${current.start_time}:00`;
    const nextEnd =
        updates.end_time !== undefined
            ? updates.end_time
            : current.end_time
            ? `${current.end_time}:00`
            : null;
    const nextLoc = updates.location !== undefined ? updates.location : current.location;
    const nextPeserta = updates.participants !== undefined ? updates.participants : current.participants;

    const sDot = String(nextStart).slice(0, 5).replace(':', '.');
    const eDot = nextEnd ? String(nextEnd).slice(0, 5).replace(':', '.') + ' WIB' : 'Selesai';
    const nextWaktuLabel = updates.waktu_label || `Pk. ${sDot} - ${eDot}`;

    await db.query(
        `UPDATE schedules
         SET title = ?, date = ?, start_time = ?, end_time = ?, waktu_label = ?, location = ?, participants = ?, updated_at = NOW()
         WHERE id = ? AND deleted_at IS NULL`,
        [nextTitle, nextDate, nextStart, nextEnd, nextWaktuLabel, nextLoc, nextPeserta, id]
    );

    const [updatedRows] = await db.query(
        'SELECT * FROM schedules WHERE id = ? AND deleted_at IS NULL',
        [id]
    );
    const updated = updatedRows[0] ? mapRowToScheduleItem(updatedRows[0]) : null;
    await recordScheduleActivity({
        scheduleId: id,
        action: 'update',
        actorPhone: actor.phone,
        actorName: actor.name,
        source: actor.source || 'Command WA',
        beforeData: current,
        afterData: updated,
    });
    return updated;
}

/**
 * Deteksi apakah pesan user adalah command manajemen schedule (!jadwal / /jadwal / atau konfirmasi YA/BATAL)
 */
function isScheduleManagementCommand(text = '', senderKey = '') {
    const clean = String(text || '').trim();
    const lower = clean.toLowerCase();

    // Cek apakah pengirim sedang memiliki konfirmasi hapus yang aktif dan membalas YA / BATAL
    if (senderKey && pendingDeleteConfirmations.has(senderKey)) {
        const pending = pendingDeleteConfirmations.get(senderKey);
        if (Date.now() <= pending.expiresAt) {
            if (isDeleteConfirmationReply(lower)) {
                return true;
            }
        } else {
            pendingDeleteConfirmations.delete(senderKey);
        }
    }

    // Command eksplisit: !jadwal ..., /jadwal ..., !schedule ..., /hapusagenda ..., /ubahagenda ..., /editagenda ...
    if (/^(!jadwal|\/jadwal|!schedule|\/schedule|!agenda)\b/i.test(lower)) return true;
    if (/^(\/hapusagenda|!hapusagenda|\/ubahagenda|!ubahagenda|\/editagenda|!editagenda)\b/i.test(lower)) return true;

    return false;
}

/**
 * Panduan lengkap command manajemen schedule
 */
function buildScheduleCommandHelpText() {
    return (
        `📋 *PANDUAN MANAJEMEN JADWAL / SCHEDULE (VIA WHATSAPP)*\n\n` +
        `1️⃣ *Lihat Daftar Jadwal & ID:*\n` +
        `• \`/jadwal list\` _(jadwal hari ini + ID)_\n` +
        `• \`/jadwal list besok\`\n` +
        `• \`/jadwal list semua\`\n` +
        `• \`/jadwal list 2026-11-26\`\n\n` +
        `2️⃣ *Tambah Jadwal Baru:*\n` +
        `Format: \`/jadwal tambah <judul> | <tanggal> | <jam mulai> | <jam selesai> | <lokasi> | <peserta (opsional)>\`\n` +
        `Contoh:\n` +
        `• \`/jadwal tambah Rapat Evaluasi SPBE | hari ini | 14:00 | 15:30 | RR Bidang Aptika | Tim SPBE\`\n` +
        `• \`/jadwal tambah Desk Aplikasi Dishut | 2026-11-26 | 09:00 | 11:00 | Aula Lt. 2\`\n\n` +
        `3️⃣ *Ubah / Edit Jadwal:*\n` +
        `Format: \`/jadwal ubah <id> | <field>=<nilai>\`\n` +
        `_(Field: judul, tanggal, mulai, selesai, lokasi, peserta)_\n` +
        `Contoh:\n` +
        `• \`/jadwal ubah 2 | lokasi=Ruang Command Center\`\n` +
        `• \`/jadwal ubah 2 | mulai=10:30 | selesai=12:00\`\n` +
        `• \`/jadwal ubah 2 | judul=Rapat Pentest SMKI | peserta=Tim Keamanan\`\n\n` +
        `4️⃣ *Hapus Jadwal (dengan Konfirmasi):*\n` +
        `Format: \`/jadwal hapus <id>\`\n` +
        `Contoh:\n` +
        `• \`/jadwal hapus 3\` _(lalu balas *YA* untuk konfirmasi)_`
    );
}

/**
 * Handler Utama Fitur 3: Eksekusi command manajemen schedule (!jadwal tambah / ubah / hapus / list)
 */
async function handleScheduleManagementCommand(msg, textMessage, botUser = null) {
    const cleanText = String(textMessage || '').trim();
    const lowerText = cleanText.toLowerCase();
    const { rawSenderJid, senderPhone, senderLid } = resolveActualSenderIdentity(msg);
    const senderKey = senderPhone || senderLid || rawSenderJid;
    const pushName = msg?.pushName || 'Rekan Aptika';

    // 1. Cek apakah ini balasan konfirmasi hapus ("YA" / "BATAL")
    if (pendingDeleteConfirmations.has(senderKey)) {
        const pending = pendingDeleteConfirmations.get(senderKey);
        if (Date.now() > pending.expiresAt) {
            pendingDeleteConfirmations.delete(senderKey);
        } else {
            if (DELETE_CONFIRMATION_NO.has(lowerText)) {
                pendingDeleteConfirmations.delete(senderKey);
                return `✅ Penghapusan jadwal *[ID: ${pending.scheduleId}] ${pending.item.kegiatan}* telah *dibatalkan*. Data jadwal tetap aman di database.`;
            }

            if (DELETE_CONFIRMATION_YES.has(lowerText)) {
                pendingDeleteConfirmations.delete(senderKey);
                await deleteScheduleFromDb(pending.scheduleId, {
                    phone: pending.actorPhone || senderPhone,
                    name: pending.actorName || pushName,
                    source: 'Command WA',
                });
                return (
                    `🗑️ *Jadwal Berhasil Dihapus!*\n\n` +
                    `• *ID Jadwal:* #${pending.scheduleId}\n` +
                    `• *Kegiatan:* ${pending.item.kegiatan}\n` +
                    `• *Tanggal:* ${formatIndoDateFromYmd(pending.item.date)}\n` +
                    `• *Waktu:* ${pending.item.waktu}\n\n` +
                    `Jadwal disembunyikan dari daftar aktif dan tercatat di *Log Aktivitas WA*, sehingga admin masih dapat memulihkannya.`
                );
            }
        }
    }

    // Normalisasi alias seperti /hapusagenda 5 -> !jadwal hapus 5, /ubahagenda 2 | ... -> !jadwal ubah 2 | ...
    let normalizedCmd = cleanText;
    if (/^(\/hapusagenda|!hapusagenda)\b/i.test(cleanText)) {
        normalizedCmd = cleanText.replace(/^(\/hapusagenda|!hapusagenda)\s*/i, '!jadwal hapus ');
    } else if (/^(\/ubahagenda|!ubahagenda|\/editagenda|!editagenda)\b/i.test(cleanText)) {
        normalizedCmd = cleanText.replace(/^(\/ubahagenda|!ubahagenda|\/editagenda|!editagenda)\s*/i, '!jadwal ubah ');
    }

    const bodyAfterPrefix = normalizedCmd
        .replace(/^(!jadwal|\/jadwal|!schedule|\/schedule|!agenda)\s*/i, '')
        .trim();

    if (!bodyAfterPrefix || /^(help|bantuan|menu|\?)$/i.test(bodyAfterPrefix)) {
        return buildScheduleCommandHelpText();
    }

    const firstSpaceIdx = bodyAfterPrefix.search(/\s/);
    const subCommand = (firstSpaceIdx === -1 ? bodyAfterPrefix : bodyAfterPrefix.slice(0, firstSpaceIdx)).toLowerCase();
    const argText = firstSpaceIdx === -1 ? '' : bodyAfterPrefix.slice(firstSpaceIdx + 1).trim();

    // ========================================================================
    // A. SUBCOMMAND: LIST / TAMPIL (!jadwal list [hari ini | besok | semua | YYYY-MM-DD])
    // ========================================================================
    if (['list', 'daftar', 'lihat', 'tampil', 'cek'].includes(subCommand)) {
        let filterLabel = '';
        let items = [];

        if (!argText || /^(hari ini|today|sekarang)$/i.test(argText)) {
            const today = getJakartaDateStr(0);
            filterLabel = `Hari Ini (${formatIndoDateFromYmd(today)})`;
            items = await getSchedulesFromDb({ date: today });
        } else if (/^(semua|all|lengkap)$/i.test(argText)) {
            filterLabel = 'Seluruh Jadwal di Database';
            items = await getSchedulesFromDb();
        } else if (/^(minggu ini|pekan ini)$/i.test(argText)) {
            const start = getJakartaDateStr(0);
            const end = getJakartaDateStr(6);
            filterLabel = `Minggu Ini (${formatIndoDateFromYmd(start)} s/d ${formatIndoDateFromYmd(end)})`;
            items = await getSchedulesFromDb({ startDate: start, endDate: end });
        } else {
            const parsedDate = parseFlexibleDateInput(argText);
            if (!parsedDate.valid) {
                return `⚠️ ${parsedDate.error}`;
            }
            filterLabel = formatIndoDateFromYmd(parsedDate.date);
            items = await getSchedulesFromDb({ date: parsedDate.date });
        }

        if (items.length === 0) {
            return (
                `📅 *Daftar Jadwal — ${filterLabel}*\n\n` +
                `Belum ada jadwal yang tercatat untuk periode ini.\n` +
                `Ketik \`/jadwal tambah <judul> | <tanggal> | <jam mulai> | <jam selesai> | <lokasi>\` untuk menambahkan.`
            );
        }

        const formattedList = items
            .map((item, idx) => {
                const loc = item.lokasi ? `\n   📍 ${item.lokasi.replace(/^Lokasi\s*:\s*/i, '')}` : '';
                const pic = item.peserta ? `\n   👥 Peserta: ${item.peserta}` : '';
                return `*${idx + 1}. [ID: ${item.id}]* (${item.date}) *${item.waktu}*\n   📌 *${item.kegiatan}*${loc}${pic}`;
            })
            .join('\n\n');

        return (
            `📋 *DAFTAR JADWAL APTIKA TOOLS*\n` +
            `Periode: *${filterLabel}* (Total: *${items.length} jadwal*)\n\n` +
            `${formattedList}\n\n` +
            `💡 _Gunakan nomor *[ID: ...]* di atas untuk mengubah (\`/jadwal ubah <id> | ...\`) atau menghapus (\`/jadwal hapus <id>\`)._`
        );
    }

    // ========================================================================
    // CEK OTORISASI ROLE UNTUK CREATE, UPDATE, DELETE (Wajib Role Admin / Koordinator)
    // ========================================================================
    const authResult = await verifySenderAuthorization(msg, botUser);
    if (!authResult.authorized) {
        return authResult.error;
    }

    // ========================================================================
    // B. SUBCOMMAND: TAMBAH / CREATE
    // Format: !jadwal tambah <judul> | <tanggal> | <jam mulai> | <jam selesai> | <lokasi> [| <peserta>]
    // ========================================================================
    if (['tambah', 'add', 'create', 'buat', 'baru'].includes(subCommand)) {
        if (!argText || !argText.includes('|')) {
            return (
                `⚠️ *Format \`/jadwal tambah\` belum lengkap.*\n\n` +
                `Gunakan format:\n` +
                `\`/jadwal tambah <judul> | <tanggal> | <jam mulai> | <jam selesai> | <lokasi>\`\n\n` +
                `*Contoh 1 (Tanggal Spesifik):*\n` +
                `\`/jadwal tambah Rapat Koordinasi SPBE | 2026-11-26 | 09:00 | 11:00 | RR Bidang Aptika\`\n\n` +
                `*Contoh 2 (Hari Ini / Besok + Peserta):*\n` +
                `\`/jadwal tambah Evaluasi Pentest Aplikasi | hari ini | 14:00 | 15:30 | Command Center | Tim SMKI\``
            );
        }

        const parts = argText.split('|').map((p) => p.trim());
        if (parts.length < 4) {
            return (
                `⚠️ *Jumlah kolom kurang!* Pastikan minimal ada *Judul | Tanggal | Jam Mulai | Jam Selesai | Lokasi* yang dipisahkan tanda \`|\`.\n\n` +
                `Contoh:\n` +
                `\`/jadwal tambah Rapat Koordinasi SPBE | besok | 09:00 | 11:00 | RR Bidang Aptika\``
            );
        }

        const [rawTitle, rawDate, rawStart, rawEnd, rawLocation = 'RR Bidang Aptika', rawPeserta = 'Tim Aptika'] = parts;

        if (!rawTitle) {
            return '⚠️ *Judul kegiatan* tidak boleh kosong.';
        }

        const dateCheck = parseFlexibleDateInput(rawDate);
        if (!dateCheck.valid) {
            return `⚠️ ${dateCheck.error}`;
        }

        const startCheck = parseFlexibleTimeInput(rawStart, false);
        if (!startCheck.valid) {
            return `⚠️ *Jam Mulai Error:* ${startCheck.error}`;
        }

        const endCheck = parseFlexibleTimeInput(rawEnd, true);
        if (!endCheck.valid) {
            return `⚠️ *Jam Selesai Error:* ${endCheck.error}`;
        }

        if (endCheck.time && endCheck.time <= startCheck.time) {
            return `⚠️ *Waktu Tidak Valid:* Jam selesai (*${endCheck.short}*) harus lebih besar daripada jam mulai (*${startCheck.short}*).`;
        }

        // Cek jadwal bentrok di tanggal tersebut
        const conflict = await checkScheduleConflictInDb(dateCheck.date, startCheck.time, endCheck.time);
        if (conflict) {
            return (
                `⚠️ *Jadwal Bentrok Terdeteksi!*\n\n` +
                `Pada tanggal *${formatIndoDateFromYmd(dateCheck.date)}* jam *${startCheck.short} - ${endCheck.short || 'Selesai'}*, sudah ada jadwal lain:\n` +
                `• *[ID: ${conflict.id}] ${conflict.kegiatan}*\n` +
                `• Waktu: *${conflict.waktu}*\n` +
                `• Lokasi: ${conflict.lokasi || '-'}\n\n` +
                `Silakan pilih jam lain atau ubah jadwal tersebut dengan \`/jadwal ubah ${conflict.id} | mulai=...\`.`
            );
        }

        const waktuLabel = `Pk. ${startCheck.dot} - ${endCheck.dot ? endCheck.dot + ' WIB' : 'Selesai'}`;
        const formattedLocation = rawLocation
            ? rawLocation.toLowerCase().startsWith('lokasi')
                ? rawLocation
                : `Lokasi : ${rawLocation}`
            : '';

        const created = await addScheduleToDb({
            title: rawTitle,
            date: dateCheck.date,
            start_time: startCheck.time,
            end_time: endCheck.time,
            waktu: waktuLabel,
            location: formattedLocation,
            participants: rawPeserta || 'Tim Aptika',
            sender: `${pushName} (${authResult.role})`,
            source: 'Command WA (/jadwal)',
            created_by_phone: authResult.phone,
            actor_name: pushName,
        });

        return (
            `✅ *Jadwal Baru Berhasil Ditambahkan!*\n\n` +
            `• *ID Jadwal:* #${created?.id}\n` +
            `• *Kegiatan:* ${created?.kegiatan}\n` +
            `• *Tanggal:* ${formatIndoDateFromYmd(dateCheck.date)} (${dateCheck.date})\n` +
            `• *Waktu:* ${created?.waktu}\n` +
            `• *Lokasi:* ${created?.lokasi || '-'}\n` +
            `• *Peserta:* ${created?.peserta}\n` +
            `• *Diinput Oleh:* ${pushName} (_Role: ${authResult.role}_)`
        );
    }

    // ========================================================================
    // C. SUBCOMMAND: UBAH / EDIT / UPDATE
    // Format: !jadwal ubah <id> | <field>=<nilai> [| <field2>=<nilai2>]
    // ========================================================================
    if (['ubah', 'edit', 'update', 'ganti'].includes(subCommand)) {
        if (!argText || !argText.includes('|')) {
            return (
                `⚠️ *Format \`/jadwal ubah\` belum lengkap.*\n\n` +
                `Gunakan format:\n` +
                `\`/jadwal ubah <id> | <field>=<nilai>\`\n` +
                `_(Field yang tersedia: \`judul\`, \`tanggal\`, \`mulai\`, \`selesai\`, \`lokasi\`, \`peserta\`)_\n\n` +
                `*Contoh:*\n` +
                `• \`/jadwal ubah 2 | lokasi=Ruang Command Center\`\n` +
                `• \`/jadwal ubah 2 | mulai=10:30 | selesai=12:00\`\n` +
                `• \`/jadwal ubah 2 | judul=Rapat Evaluasi SMKI | tanggal=besok\``
            );
        }

        const parts = argText.split('|').map((p) => p.trim()).filter(Boolean);
        const scheduleId = parseInt(parts[0].replace(/[^0-9]/g, ''), 10);

        if (!scheduleId) {
            return `⚠️ *ID Jadwal tidak valid.* Ketik \`/jadwal list\` terlebih dahulu untuk melihat nomor \`[ID: ...]\` jadwal.`;
        }

        await ensureSchedulesTableAndSeed();
        const [existingRows] = await db.query(
            'SELECT * FROM schedules WHERE id = ? AND deleted_at IS NULL',
            [scheduleId]
        );
        if (existingRows.length === 0) {
            return `⚠️ Jadwal dengan *ID #${scheduleId}* tidak ditemukan di database. Ketik \`/jadwal list\` untuk melihat daftar ID yang tersedia.`;
        }

        const currentItem = mapRowToScheduleItem(existingRows[0]);
        const updates = {};
        const changedFieldsLog = [];

        for (let i = 1; i < parts.length; i++) {
            const pair = parts[i];
            const eqIdx = pair.indexOf('=');
            if (eqIdx === -1) {
                return `⚠️ Format perubahan *"${pair}"* salah. Gunakan tanda \`=\` seperti \`lokasi=Ruang Rapat Lt. 2\` atau \`mulai=10:00\`.`;
            }

            const rawField = pair.slice(0, eqIdx).trim().toLowerCase();
            const rawVal = pair.slice(eqIdx + 1).trim();

            if (!rawVal) {
                return `⚠️ Nilai untuk field *"${rawField}"* tidak boleh kosong.`;
            }

            if (['judul', 'title', 'kegiatan', 'nama'].includes(rawField)) {
                updates.title = rawVal;
                changedFieldsLog.push(`Judul -> *${rawVal}*`);
            } else if (['tanggal', 'date', 'tgl'].includes(rawField)) {
                const dCheck = parseFlexibleDateInput(rawVal);
                if (!dCheck.valid) return `⚠️ ${dCheck.error}`;
                updates.date = dCheck.date;
                changedFieldsLog.push(`Tanggal -> *${formatIndoDateFromYmd(dCheck.date)}*`);
            } else if (['mulai', 'jam_mulai', 'start', 'start_time', 'jam'].includes(rawField)) {
                const tCheck = parseFlexibleTimeInput(rawVal, false);
                if (!tCheck.valid) return `⚠️ ${tCheck.error}`;
                updates.start_time = tCheck.time;
                changedFieldsLog.push(`Jam Mulai -> *${tCheck.short}*`);
            } else if (['selesai', 'jam_selesai', 'end', 'end_time'].includes(rawField)) {
                const tCheck = parseFlexibleTimeInput(rawVal, true);
                if (!tCheck.valid) return `⚠️ ${tCheck.error}`;
                updates.end_time = tCheck.time;
                changedFieldsLog.push(`Jam Selesai -> *${tCheck.short || 'Selesai'}*`);
            } else if (['lokasi', 'location', 'tempat', 'ruang'].includes(rawField)) {
                updates.location = rawVal.toLowerCase().startsWith('lokasi') ? rawVal : `Lokasi : ${rawVal}`;
                changedFieldsLog.push(`Lokasi -> *${rawVal}*`);
            } else if (['peserta', 'participants', 'pic', 'tim'].includes(rawField)) {
                updates.participants = rawVal;
                changedFieldsLog.push(`Peserta -> *${rawVal}*`);
            } else {
                return `⚠️ Field *"${rawField}"* tidak dikenali. Gunakan salah satu dari: \`judul\`, \`tanggal\`, \`mulai\`, \`selesai\`, \`lokasi\`, atau \`peserta\`.`;
            }
        }

        const finalDate = updates.date || currentItem.date;
        const finalStart = updates.start_time || `${currentItem.start_time}:00`;
        const finalEnd =
            updates.end_time !== undefined
                ? updates.end_time
                : currentItem.end_time
                ? `${currentItem.end_time}:00`
                : null;

        if (finalEnd && finalEnd <= finalStart) {
            return `⚠️ *Waktu Tidak Valid:* Jam selesai (*${String(finalEnd).slice(0, 5)}*) harus lebih besar dari jam mulai (*${String(finalStart).slice(0, 5)}*).`;
        }

        const conflict = await checkScheduleConflictInDb(finalDate, finalStart, finalEnd, scheduleId);
        if (conflict) {
            return (
                `⚠️ *Perubahan Ditolak karena Jadwal Bentrok!*\n\n` +
                `Waktu baru yang kamu pilih bertabrakan dengan:\n` +
                `• *[ID: ${conflict.id}] ${conflict.kegiatan}* (${conflict.waktu})`
            );
        }

        const updated = await updateScheduleInDb(scheduleId, updates, {
            phone: authResult.phone,
            name: pushName,
            source: 'Command WA',
        });
        return (
            `✅ *Jadwal [ID: ${scheduleId}] Berhasil Diperbarui!*\n\n` +
            `🔧 *Perubahan:* ${changedFieldsLog.join(', ')}\n\n` +
            `📌 *Data Jadwal Terbaru:*\n` +
            `• *Kegiatan:* ${updated.kegiatan}\n` +
            `• *Tanggal:* ${formatIndoDateFromYmd(updated.date)} (${updated.date})\n` +
            `• *Waktu:* ${updated.waktu}\n` +
            `• *Lokasi:* ${updated.lokasi || '-'}\n` +
            `• *Peserta:* ${updated.peserta}`
        );
    }

    // ========================================================================
    // D. SUBCOMMAND: HAPUS / DELETE (Dengan Konfirmasi 2 Langkah "YA")
    // Format: !jadwal hapus <id>
    // ========================================================================
    if (['hapus', 'delete', 'del', 'remove', 'batal'].includes(subCommand)) {
        const scheduleId = parseInt(argText.replace(/[^0-9]/g, ''), 10);
        if (!scheduleId) {
            return (
                `⚠️ *Masukkan ID jadwal yang ingin dihapus.*\n` +
                `Contoh: \`/jadwal hapus 2\`\n\n` +
                `_(Ketik \`/jadwal list\` untuk melihat nomor ID jadwal)_`
            );
        }

        await ensureSchedulesTableAndSeed();
        const [existingRows] = await db.query(
            'SELECT * FROM schedules WHERE id = ? AND deleted_at IS NULL',
            [scheduleId]
        );
        if (existingRows.length === 0) {
            return `⚠️ Jadwal dengan *ID #${scheduleId}* tidak ditemukan di database. Ketik \`/jadwal list\` untuk mengecek ID yang tersedia.`;
        }

        const targetItem = mapRowToScheduleItem(existingRows[0]);
        pendingDeleteConfirmations.set(senderKey, {
            scheduleId,
            item: targetItem,
            actorPhone: authResult.phone,
            actorName: pushName,
            expiresAt: Date.now() + 90 * 1000, // Berlaku 90 detik
        });

        return (
            `⚠️ *KONFIRMASI HAPUS JADWAL*\n\n` +
            `Apakah kamu yakin ingin menghapus jadwal berikut?\n` +
            `• *ID:* #${targetItem.id}\n` +
            `• *Kegiatan:* ${targetItem.kegiatan}\n` +
            `• *Tanggal:* ${formatIndoDateFromYmd(targetItem.date)}\n` +
            `• *Waktu:* ${targetItem.waktu}\n` +
            `• *Lokasi:* ${targetItem.lokasi || '-'}\n\n` +
            `👉 Balas *YA* (dalam 90 detik) untuk melanjutkan penghapusan, atau balas *BATAL* untuk membatalkan.`
        );
    }

    return buildScheduleCommandHelpText();
}

module.exports = {
    ensureSchedulesTableAndSeed,
    getSchedulesFromDb,
    addScheduleToDb,
    updateScheduleInDb,
    deleteScheduleFromDb,
    markSchedulesSentInDb,
    isLikelyScheduleQuestion,
    parseScheduleIntent,
    answerScheduleQuery,
    isScheduleManagementCommand,
    isDeleteConfirmationReply,
    handleScheduleManagementCommand,
    buildScheduleCommandHelpText,
    resolveActualSenderIdentity,
    normalizeWaPhone,
    getJakartaDateStr,
    formatIndoDateFromYmd,
    getScheduleActivityLogs,
    restoreScheduleFromActivity,
    deleteScheduleActivityLog,
    verifySenderAuthorization,
};
