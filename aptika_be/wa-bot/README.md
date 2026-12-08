# WA Bot Aptika Tools

Bot WhatsApp Bidang Aptika: menjawab pertanyaan berbasis data Aptika Tools (Gemini), mengelola agenda lewat WhatsApp, dan mengirim siaran agenda harian. Dilengkapi konsol admin di `http://localhost:3005`.

## Prasyarat

- Node.js 20 atau lebih baru
- Database MySQL Aptika Tools sudah berjalan (Docker `raptika_mysql`, port 3307)
- Backend Laravel Aptika Tools berjalan di `http://127.0.0.1:8000` (untuk login konsol)
- Kunci API Gemini (opsional, tanpa kunci bot memakai jawaban cadangan dari database)

## Aktivasi

```bash
cd aptika_be/wa-bot
npm install
cp .env.example .env      # Windows: copy .env.example .env
# isi .env sesuai lingkungan
npm start
```

Lalu:

1. Buka `http://localhost:3005` dan masuk dengan akun **admin** Aptika Tools.
2. Buka menu **Koneksi**, pindai kode QR dari WhatsApp ponsel nomor bot (Perangkat tertaut, Tautkan perangkat).
3. Buka menu **Nomor akses** dan daftarkan nomor yang boleh menambah, mengubah, dan menghapus agenda.

Sesi WhatsApp tersimpan di folder `auth_info_baileys/` (tidak ikut di-commit). Selama folder ini ada, bot tidak perlu dipindai ulang.

Tabel `wa_authorized_numbers` dibuat otomatis oleh bot bila belum ada.

## Cara pakai di WhatsApp

Bot hanya bekerja untuk pesan yang diawali `/aptika`, di grup maupun chat personal.

| Pesan | Hasil |
| --- | --- |
| `/aptika` | Sapaan dan contoh perintah |
| `/aptika jadwal hari ini` | Bahasa bebas, dipahami Smart AI |
| `/aptika tambah agenda rapat SPBE besok jam 10 sampai 12` | Menambah agenda (nomor terdaftar) |
| `/aptika /menu` | Daftar perintah lengkap |
| `/aptika /jadwal list besok` | Daftar jadwal |
| `/aptika /bot on`, `silent`, `off` | Mode bot di grup (admin) |

Peran nomor akses:

- **Koordinator**: tambah, ubah, hapus agenda.
- **Admin**: seperti koordinator, ditambah mengubah mode bot di grup.

Nomor yang ditautkan sebagai bot otomatis dianggap admin.

## Tes

```bash
node --test waHandler.test.cjs waCommandOrigin.test.cjs commandRateLimiter.test.cjs config/geminiPrompt.test.cjs
```

## File yang tidak boleh di-commit

`.env`, `auth_info_baileys/`, `node_modules/`, dan `*.log` sudah diabaikan oleh `.gitignore`.
