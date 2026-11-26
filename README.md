# Aptika Tools — Backend, Frontend & WhatsApp AI Assistant

Repositori terintegrasi **Aptika Tools** (Bidang Aplikasi dan Informatika - Diskominfo Provinsi Jawa Barat), mencakup:
- **`aptika_be/`** — Backend Laravel + Layanan WhatsApp Bot (Baileys) & Asisten AI (Google Gemini API berbasis Database).
- **`aptika_fe/`** — Frontend Portal & Dashboard Next.js.

## Cara Menjalankan Project

1. Salin file `.env.example` menjadi `.env` di dalam `aptika_be/` dan `aptika_fe/`.
2. Isi `GEMINI_API_KEY=` di dalam `aptika_be/.env`.
3. Jalankan container database & backend Laravel (`docker compose up -d` di dalam `aptika_be`).
4. Jalankan server WhatsApp Bot (`cd aptika_be/wa-bot && npm install && node index.js`).
5. Jalankan server Frontend Next.js (`cd aptika_fe && npm install && npm run dev`).
