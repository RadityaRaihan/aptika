// Kelola nomor WhatsApp yang boleh menambah, mengubah, dan menghapus jadwal lewat bot
// (tabel `wa_authorized_numbers`, dipakai juga oleh verifySenderAuthorization).
const db = require('./db');

const ROLES = ['admin', 'koordinator'];

// Struktur sama dengan migrasi Laravel 2026_11_25_000002_create_wa_authorized_numbers_table
async function ensureAuthorizedNumbersTable() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS wa_authorized_numbers (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            phone VARCHAR(32) NOT NULL UNIQUE COMMENT 'Normalized to 62xxx',
            lid VARCHAR(64) NULL COMMENT 'Baileys @lid identifier if available',
            name VARCHAR(120) NOT NULL,
            role VARCHAR(32) NOT NULL DEFAULT 'koordinator' COMMENT 'admin | koordinator',
            user_id BIGINT UNSIGNED NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            created_at TIMESTAMP NULL,
            updated_at TIMESTAMP NULL,
            INDEX wa_authorized_numbers_lid_index (lid)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

/** Ubah "0812-3456 789", "+62 812..." menjadi "62812..." */
function normalizePhoneInput(raw) {
    let digits = String(raw || '').replace(/[^0-9]/g, '');
    if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
    else if (digits.startsWith('8')) digits = `62${digits}`;
    return digits;
}

class ValidationError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

function validateRole(role) {
    const clean = String(role || '').trim().toLowerCase();
    if (!ROLES.includes(clean)) throw new ValidationError('Peran harus admin atau koordinator.');
    return clean;
}

function validateName(name) {
    const clean = String(name || '').trim();
    if (!clean) throw new ValidationError('Nama wajib diisi.');
    if (clean.length > 120) throw new ValidationError('Nama maksimal 120 karakter.');
    return clean;
}

function mapRow(row) {
    return {
        id: row.id,
        phone: row.phone,
        name: row.name,
        role: row.role,
        isActive: Boolean(row.is_active),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

async function listAuthorizedNumbers() {
    await ensureAuthorizedNumbersTable();
    const [rows] = await db.query(
        `SELECT id, phone, name, role, is_active, created_at, updated_at
         FROM wa_authorized_numbers
         WHERE phone <> '6280000000000'
         ORDER BY role = 'admin' DESC, name ASC`
    );
    return rows.map(mapRow);
}

async function addAuthorizedNumber({ phone, name, role }) {
    await ensureAuthorizedNumbersTable();
    const cleanPhone = normalizePhoneInput(phone);
    if (!/^62\d{8,13}$/.test(cleanPhone)) {
        throw new ValidationError('Nomor WhatsApp tidak valid. Contoh: 081234567890 atau 6281234567890.');
    }
    const cleanName = validateName(name);
    const cleanRole = validateRole(role);

    const [existing] = await db.query('SELECT id FROM wa_authorized_numbers WHERE phone = ? LIMIT 1', [cleanPhone]);
    if (existing.length > 0) throw new ValidationError(`Nomor ${cleanPhone} sudah terdaftar.`, 409);

    const [result] = await db.query(
        `INSERT INTO wa_authorized_numbers (phone, name, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, 1, NOW(), NOW())`,
        [cleanPhone, cleanName, cleanRole]
    );
    const [rows] = await db.query('SELECT * FROM wa_authorized_numbers WHERE id = ?', [result.insertId]);
    return mapRow(rows[0]);
}

async function updateAuthorizedNumber(id, updates = {}) {
    await ensureAuthorizedNumbersTable();
    const fields = [];
    const values = [];
    if (updates.name !== undefined) {
        fields.push('name = ?');
        values.push(validateName(updates.name));
    }
    if (updates.role !== undefined) {
        fields.push('role = ?');
        values.push(validateRole(updates.role));
    }
    if (updates.isActive !== undefined) {
        fields.push('is_active = ?');
        values.push(updates.isActive ? 1 : 0);
    }
    if (fields.length === 0) throw new ValidationError('Tidak ada perubahan yang dikirim.');

    const [result] = await db.query(
        `UPDATE wa_authorized_numbers SET ${fields.join(', ')}, updated_at = NOW() WHERE id = ? AND phone <> '6280000000000'`,
        [...values, id]
    );
    if (result.affectedRows === 0) throw new ValidationError('Nomor tidak ditemukan.', 404);
    const [rows] = await db.query('SELECT * FROM wa_authorized_numbers WHERE id = ?', [id]);
    return mapRow(rows[0]);
}

async function deleteAuthorizedNumber(id) {
    await ensureAuthorizedNumbersTable();
    const [result] = await db.query(
        "DELETE FROM wa_authorized_numbers WHERE id = ? AND phone <> '6280000000000'",
        [id]
    );
    if (result.affectedRows === 0) throw new ValidationError('Nomor tidak ditemukan.', 404);
}

module.exports = {
    ROLES,
    ValidationError,
    normalizePhoneInput,
    ensureAuthorizedNumbersTable,
    listAuthorizedNumbers,
    addAuthorizedNumber,
    updateAuthorizedNumber,
    deleteAuthorizedNumber,
};
