<?php

namespace Database\Seeders;

use App\Models\Schedule;
use Carbon\Carbon;
use Illuminate\Database\Seeder;

class ScheduleSeeder extends Seeder
{
    /**
     * Impor data lama dari wa-bot/data_agendas.json (tanpa menghapus file JSON)
     * dan tambahkan jadwal contoh hari ini, besok, dan minggu ini jika tabel masih kosong.
     */
    public function run(): void
    {
        $today = Carbon::now('Asia/Jakarta')->format('Y-m-d');
        $tomorrow = Carbon::now('Asia/Jakarta')->addDay()->format('Y-m-d');
        $dayAfter = Carbon::now('Asia/Jakarta')->addDays(2)->format('Y-m-d');

        // 1. Impor dari wa-bot/data_agendas.json jika ada
        $jsonPath = base_path('wa-bot/data_agendas.json');
        if (file_exists($jsonPath)) {
            $raw = file_get_contents($jsonPath);
            $items = json_decode((string) $raw, true);
            if (is_array($items)) {
                foreach ($items as $item) {
                    $title = trim((string) ($item['kegiatan'] ?? $item['content'] ?? ''));
                    if ($title === '') {
                        continue;
                    }
                    $waktu = trim((string) ($item['waktu'] ?? 'Pk. 09.00 - Selesai'));
                    [$startTime, $endTime] = self::parseWaktuRange($waktu);

                    Schedule::firstOrCreate(
                        [
                            'title' => $title,
                            'date' => $item['date'] ?? $today,
                            'start_time' => $startTime,
                        ],
                        [
                            'end_time' => $endTime,
                            'waktu_label' => $waktu,
                            'location' => $item['lokasi'] ?? '',
                            'participants' => $item['peserta'] ?? 'Tim Aptika',
                            'sender' => $item['sender'] ?? 'Impor JSON',
                            'source' => $item['source'] ?? 'JSON Import',
                            'schedule_for' => $item['scheduleFor'] ?? 'Besok 07:00 WIB',
                            'status' => $item['status'] ?? 'Terjadwal',
                        ]
                    );
                }
            }
        }

        // 2. Jika belum ada jadwal hari ini, tambahkan jadwal contoh terurut waktu untuk uji Fitur 2
        if (Schedule::where('date', $today)->count() === 0) {
            $samples = [
                [
                    'title' => 'Apel Pagi & Briefing Kinerja Bidang Aptika',
                    'date' => $today,
                    'start_time' => '08:00:00',
                    'end_time' => '09:00:00',
                    'waktu_label' => 'Pk. 08.00 - 09.00 WIB',
                    'location' => 'Lokasi : Halaman & RR Bidang Aptika',
                    'participants' => 'Seluruh Pegawai Bidang Aptika',
                    'sender' => 'Kepala Bidang Aptika',
                    'source' => 'Database Seeder',
                ],
                [
                    'title' => 'Desk Evaluasi & Integrasi Aplikasi Layanan Perangkat Daerah',
                    'date' => $today,
                    'start_time' => '10:00:00',
                    'end_time' => '11:30:00',
                    'waktu_label' => 'Pk. 10.00 - 11.30 WIB',
                    'location' => 'Lokasi : Ruang Rapat Bidang Aptika Lt. 2',
                    'participants' => 'Tim Layanan dan Tim Interoperabilitas',
                    'sender' => 'Admin Aptika',
                    'source' => 'Database Seeder',
                ],
                [
                    'title' => 'Review Standar Keamanan Informasi (SMKI ISO 27001) & Hasil Pentest',
                    'date' => $today,
                    'start_time' => '13:30:00',
                    'end_time' => '15:00:00',
                    'waktu_label' => 'Pk. 13.30 - 15.00 WIB',
                    'location' => 'Lokasi : Ruang Command Center Diskominfo Jabar',
                    'participants' => 'Tim Keamanan Informasi & Pengelolaan Aplikasi',
                    'sender' => 'Admin Aptika',
                    'source' => 'Database Seeder',
                ],
                [
                    'title' => 'Sinkronisasi Rekapitulasi Data IKI Report & Monitoring Magang',
                    'date' => $today,
                    'start_time' => '15:30:00',
                    'end_time' => '16:30:00',
                    'waktu_label' => 'Pk. 15.30 - 16.30 WIB',
                    'location' => 'Lokasi : RR Bidang Aptika',
                    'participants' => 'Koordinator Tim & Mentor Magang',
                    'sender' => 'Admin Aptika',
                    'source' => 'Database Seeder',
                ],
                [
                    'title' => 'Rapat Koordinasi Replikasi Aplikasi Kabupaten/Kota se-Jawa Barat',
                    'date' => $tomorrow,
                    'start_time' => '09:00:00',
                    'end_time' => '11:00:00',
                    'waktu_label' => 'Pk. 09.00 - 11.00 WIB',
                    'location' => 'Lokasi : Aula Diskominfo Provinsi Jawa Barat',
                    'participants' => 'Tim Rekayasa Aplikasi & Perwakilan Diskominfo Kab/Kota',
                    'sender' => 'Kepala Bidang Aptika',
                    'source' => 'Database Seeder',
                ],
                [
                    'title' => 'Pendampingan Teknis Permohonan Perubahan TI (RFC) Perangkat Daerah',
                    'date' => $tomorrow,
                    'start_time' => '13:30:00',
                    'end_time' => '15:30:00',
                    'waktu_label' => 'Pk. 13.30 - 15.30 WIB',
                    'location' => 'Lokasi : RR Bidang Aptika',
                    'participants' => 'Tim Pengelolaan Aplikasi',
                    'sender' => 'Admin Aptika',
                    'source' => 'Database Seeder',
                ],
                [
                    'title' => 'Evaluasi Mingguan Proyek Manajemen Tugas Digital Aptika Tools',
                    'date' => $dayAfter,
                    'start_time' => '09:30:00',
                    'end_time' => '11:00:00',
                    'waktu_label' => 'Pk. 09.30 - 11.00 WIB',
                    'location' => 'Lokasi : RR Bidang Aptika',
                    'participants' => 'Seluruh Ketua Tim Bidang Aptika',
                    'sender' => 'Kepala Bidang Aptika',
                    'source' => 'Database Seeder',
                ],
            ];

            foreach ($samples as $sample) {
                Schedule::create($sample);
            }
        }
    }

    public static function parseWaktuRange(string $waktuStr): array
    {
        if (preg_match('/(\d{1,2})[.:](\d{2})(?:\s*[-–]\s*(\d{1,2})[.:](\d{2}))?/i', $waktuStr, $m)) {
            $sh = str_pad($m[1], 2, '0', STR_PAD_LEFT);
            $sm = str_pad($m[2], 2, '0', STR_PAD_LEFT);
            $start = "{$sh}:{$sm}:00";
            $end = null;
            if (!empty($m[3]) && !empty($m[4])) {
                $eh = str_pad($m[3], 2, '0', STR_PAD_LEFT);
                $em = str_pad($m[4], 2, '0', STR_PAD_LEFT);
                $end = "{$eh}:{$em}:00";
            }
            return [$start, $end];
        }
        return ['09:00:00', null];
    }
}
