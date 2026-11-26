<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Schedule;
use App\Models\WaAuthorizedNumber;
use Carbon\Carbon;
use Database\Seeders\ScheduleSeeder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ScheduleController extends Controller
{
    /**
     * Cek otorisasi nomor pengirim WA pada tabel `wa_authorized_numbers`
     * Mendukung pengecekan via nomor 62xxx maupun Baileys @lid.
     */
    private function checkWaAuthorization(Request $request): array
    {
        $rawPhone = (string) ($request->input('sender_phone') ?? $request->header('X-WA-Phone') ?? '');
        $rawLid = (string) ($request->input('sender_lid') ?? $request->header('X-WA-Lid') ?? '');

        // Jika tidak dikirim (misal dari Web Dashboard langsung), izinkan sebagai Admin Web
        if ($rawPhone === '' && $rawLid === '') {
            return ['authorized' => true, 'role' => 'admin', 'phone' => '6280000000000', 'name' => 'Admin Web'];
        }

        $normalizedPhone = WaAuthorizedNumber::normalizePhone($rawPhone);
        $cleanLid = preg_replace('/@.*$/', '', trim($rawLid));
        $cleanLid = preg_replace('/:[0-9]+$/', '', $cleanLid);

        $query = WaAuthorizedNumber::where('is_active', true)
            ->whereIn('role', ['admin', 'koordinator']);

        $record = null;
        if ($normalizedPhone !== '') {
            $record = (clone $query)->where('phone', $normalizedPhone)->first();
        }
        if (!$record && $cleanLid !== '') {
            $record = (clone $query)->where(function ($q) use ($cleanLid, $rawLid) {
                $q->where('lid', $cleanLid)
                  ->orWhere('lid', $rawLid)
                  ->orWhere('phone', $cleanLid);
            })->first();
        }

        if (!$record) {
            return [
                'authorized' => false,
                'phone' => $normalizedPhone ?: $rawPhone,
                'error' => 'Maaf, nomor WhatsApp kamu belum terdaftar dengan role Admin/Koordinator untuk mengelola jadwal. Silakan hubungi Admin Aptika Tools 🙏',
            ];
        }

        return [
            'authorized' => true,
            'role' => $record->role,
            'phone' => $record->phone,
            'name' => $record->name,
        ];
    }

    /**
     * Cek apakah ada jadwal bentrok pada tanggal dan jam yang sama
     */
    private function findConflictingSchedule(string $date, string $startTime, ?string $endTime, ?int $excludeId = null): ?Schedule
    {
        $effectiveEnd = $endTime ?: Carbon::createFromFormat('H:i:s', substr($startTime, 0, 5) . ':00')
            ->addHour()
            ->format('H:i:s');

        $candidates = Schedule::whereDate('date', $date)
            ->when($excludeId, fn($q) => $q->where('id', '!=', $excludeId))
            ->orderBy('start_time', 'asc')
            ->get();

        foreach ($candidates as $item) {
            $itemStart = strlen((string) $item->start_time) === 5 ? $item->start_time . ':00' : (string) $item->start_time;
            $itemEnd = $item->end_time
                ? (strlen((string) $item->end_time) === 5 ? $item->end_time . ':00' : (string) $item->end_time)
                : Carbon::createFromFormat('H:i:s', substr($itemStart, 0, 5) . ':00')->addHour()->format('H:i:s');

            if ($startTime < $itemEnd && $effectiveEnd > $itemStart) {
                return $item;
            }
        }

        return null;
    }

    /**
     * GET /api/schedules
     * Mendukung filter date, start_date, end_date, limit, dan ordinal.
     */
    public function index(Request $request): JsonResponse
    {
        $query = Schedule::query();

        if ($request->filled('date')) {
            $query->whereDate('date', $request->string('date'));
        } elseif ($request->filled('start_date') && $request->filled('end_date')) {
            $query->whereBetween('date', [
                $request->string('start_date'),
                $request->string('end_date'),
            ]);
        }

        $items = $query
            ->orderBy('date', 'asc')
            ->orderBy('start_time', 'asc')
            ->orderBy('id', 'asc')
            ->get();

        $totalMatching = $items->count();

        if ($request->filled('ordinal')) {
            $ordinal = max(1, (int) $request->input('ordinal'));
            $single = $items->slice($ordinal - 1, 1)->values();
            return response()->json([
                'success' => true,
                'total_matching' => $totalMatching,
                'ordinal' => $ordinal,
                'data' => $single->map->toAgendaPayload(),
            ]);
        }

        if ($request->filled('limit')) {
            $limit = max(1, (int) $request->input('limit'));
            $items = $items->take($limit)->values();
        }

        return response()->json([
            'success' => true,
            'total_matching' => $totalMatching,
            'data' => $items->map->toAgendaPayload(),
        ]);
    }

    /**
     * POST /api/schedules
     */
    public function store(Request $request): JsonResponse
    {
        if ($request->boolean('enforce_wa_auth') || $request->filled('sender_phone') || $request->filled('sender_lid')) {
            $auth = $this->checkWaAuthorization($request);
            if (!$auth['authorized']) {
                return response()->json(['success' => false, 'error' => $auth['error']], 403);
            }
        }

        $title = trim((string) ($request->input('title') ?? $request->input('kegiatan') ?? $request->input('content') ?? ''));
        if ($title === '') {
            return response()->json(['success' => false, 'error' => 'Judul/nama kegiatan wajib diisi'], 422);
        }

        $date = $request->input('date') ?: Carbon::now('Asia/Jakarta')->format('Y-m-d');
        $waktu = trim((string) ($request->input('waktu') ?? ''));

        if ($request->filled('start_time')) {
            $startTime = strlen($request->string('start_time')) === 5
                ? $request->string('start_time') . ':00'
                : (string) $request->string('start_time');
            $endTime = $request->filled('end_time')
                ? (strlen($request->string('end_time')) === 5 ? $request->string('end_time') . ':00' : (string) $request->string('end_time'))
                : null;
            if ($waktu === '') {
                $sLabel = str_replace(':', '.', substr($startTime, 0, 5));
                $eLabel = $endTime ? str_replace(':', '.', substr($endTime, 0, 5)) . ' WIB' : 'Selesai';
                $waktu = "Pk. {$sLabel} - {$eLabel}";
            }
        } else {
            [$startTime, $endTime] = ScheduleSeeder::parseWaktuRange($waktu ?: 'Pk. 09.00 - Selesai');
            if ($waktu === '') {
                $waktu = 'Pk. 09.00 - Selesai';
            }
        }

        if ($endTime && $endTime <= $startTime) {
            return response()->json([
                'success' => false,
                'error' => "Jam selesai ({$endTime}) harus lebih besar dari jam mulai ({$startTime}).",
            ], 422);
        }

        if ($request->boolean('check_conflict', false)) {
            $conflict = $this->findConflictingSchedule($date, $startTime, $endTime);
            if ($conflict) {
                return response()->json([
                    'success' => false,
                    'conflict' => true,
                    'error' => "Jadwal bentrok dengan [ID: {$conflict->id}] \"{$conflict->title}\" ({$conflict->waktu_label}) pada tanggal {$date}.",
                    'conflicting_item' => $conflict->toAgendaPayload(),
                ], 409);
            }
        }

        $schedule = Schedule::create([
            'title' => $title,
            'date' => $date,
            'start_time' => $startTime,
            'end_time' => $endTime,
            'waktu_label' => $waktu,
            'location' => $request->input('location') ?? $request->input('lokasi') ?? '',
            'participants' => $request->input('participants') ?? $request->input('peserta') ?? 'Tim Aptika',
            'description' => $request->input('description'),
            'sender' => $request->input('sender') ?? 'Admin Web',
            'source' => $request->input('source') ?? 'Web Dashboard',
            'schedule_for' => $request->input('scheduleFor') ?? 'Besok 07:00 WIB',
            'status' => $request->input('status') ?? 'Terjadwal',
            'created_by_phone' => $request->input('created_by_phone') ?? $request->input('sender_phone'),
        ]);

        return response()->json([
            'success' => true,
            'item' => $schedule->toAgendaPayload(),
        ], 201);
    }

    /**
     * PUT/PATCH /api/schedules/{schedule}
     */
    public function update(Request $request, Schedule $schedule): JsonResponse
    {
        if ($request->boolean('enforce_wa_auth') || $request->filled('sender_phone') || $request->filled('sender_lid')) {
            $auth = $this->checkWaAuthorization($request);
            if (!$auth['authorized']) {
                return response()->json(['success' => false, 'error' => $auth['error']], 403);
            }
        }

        $title = $request->filled('title') || $request->filled('kegiatan')
            ? trim((string) ($request->input('title') ?? $request->input('kegiatan')))
            : $schedule->title;

        $date = $request->filled('date')
            ? (string) $request->string('date')
            : ($schedule->date instanceof Carbon ? $schedule->date->format('Y-m-d') : substr((string) $schedule->date, 0, 10));

        $startTime = $request->filled('start_time')
            ? (strlen($request->string('start_time')) === 5 ? $request->string('start_time') . ':00' : (string) $request->string('start_time'))
            : (string) $schedule->start_time;

        $endTime = $request->has('end_time')
            ? ($request->filled('end_time')
                ? (strlen($request->string('end_time')) === 5 ? $request->string('end_time') . ':00' : (string) $request->string('end_time'))
                : null)
            : $schedule->end_time;

        if ($endTime && $endTime <= $startTime) {
            return response()->json([
                'success' => false,
                'error' => "Jam selesai ({$endTime}) harus lebih besar dari jam mulai ({$startTime}).",
            ], 422);
        }

        if ($request->boolean('check_conflict', false)) {
            $conflict = $this->findConflictingSchedule($date, $startTime, $endTime, $schedule->id);
            if ($conflict) {
                return response()->json([
                    'success' => false,
                    'conflict' => true,
                    'error' => "Jadwal bentrok dengan [ID: {$conflict->id}] \"{$conflict->title}\" ({$conflict->waktu_label}) pada tanggal {$date}.",
                    'conflicting_item' => $conflict->toAgendaPayload(),
                ], 409);
            }
        }

        $sLabel = str_replace(':', '.', substr($startTime, 0, 5));
        $eLabel = $endTime ? str_replace(':', '.', substr($endTime, 0, 5)) . ' WIB' : 'Selesai';
        $waktuLabel = $request->filled('waktu')
            ? (string) $request->string('waktu')
            : "Pk. {$sLabel} - {$eLabel}";

        $schedule->update([
            'title' => $title,
            'date' => $date,
            'start_time' => $startTime,
            'end_time' => $endTime,
            'waktu_label' => $waktuLabel,
            'location' => $request->has('location') || $request->has('lokasi')
                ? (string) ($request->input('location') ?? $request->input('lokasi') ?? '')
                : $schedule->location,
            'participants' => $request->has('participants') || $request->has('peserta')
                ? (string) ($request->input('participants') ?? $request->input('peserta') ?? 'Tim Aptika')
                : $schedule->participants,
            'status' => $request->input('status') ?? $schedule->status,
        ]);

        return response()->json([
            'success' => true,
            'item' => $schedule->fresh()->toAgendaPayload(),
        ]);
    }

    /**
     * DELETE /api/schedules/{schedule}
     */
    public function destroy(Request $request, Schedule $schedule): JsonResponse
    {
        if ($request->boolean('enforce_wa_auth') || $request->filled('sender_phone') || $request->filled('sender_lid')) {
            $auth = $this->checkWaAuthorization($request);
            if (!$auth['authorized']) {
                return response()->json(['success' => false, 'error' => $auth['error']], 403);
            }
        }

        $deletedPayload = $schedule->toAgendaPayload();
        $schedule->delete();

        return response()->json([
            'success' => true,
            'deleted' => $deletedPayload,
        ]);
    }

    /**
     * GET /api/wa/authorized-numbers
     */
    public function listAuthorizedNumbers(): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => WaAuthorizedNumber::orderBy('id', 'asc')->get(),
        ]);
    }

    /**
     * POST /api/wa/check-role
     */
    public function checkRole(Request $request): JsonResponse
    {
        $auth = $this->checkWaAuthorization($request);
        return response()->json($auth, $auth['authorized'] ? 200 : 403);
    }
}
