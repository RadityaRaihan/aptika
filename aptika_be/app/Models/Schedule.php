<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Schedule extends Model
{
    use SoftDeletes;

    protected $table = 'schedules';

    protected $fillable = [
        'title',
        'date',
        'start_time',
        'end_time',
        'waktu_label',
        'location',
        'participants',
        'description',
        'sender',
        'source',
        'schedule_for',
        'status',
        'created_by_phone',
    ];

    protected $casts = [
        'date' => 'date:Y-m-d',
    ];

    /**
     * Format item schedule agar kompatibel dengan baik di WA Bot maupun Web Dashboard (/wa-bot).
     */
    public function toAgendaPayload(): array
    {
        $startStr = substr((string) $this->start_time, 0, 5);
        $endStr = $this->end_time ? substr((string) $this->end_time, 0, 5) . ' WIB' : 'Selesai';
        $waktu = $this->waktu_label ?: ('Pk. ' . str_replace(':', '.', $startStr) . ' - ' . str_replace(':', '.', $endStr));

        return [
            'id' => $this->id,
            'title' => $this->title,
            'kegiatan' => $this->title,
            'date' => $this->date instanceof \Carbon\CarbonInterface ? $this->date->format('Y-m-d') : (string) $this->date,
            'start_time' => $startStr,
            'end_time' => $this->end_time ? substr((string) $this->end_time, 0, 5) : null,
            'waktu' => $waktu,
            'location' => (string) ($this->location ?? ''),
            'lokasi' => (string) ($this->location ?? ''),
            'participants' => (string) ($this->participants ?: 'Tim Aptika'),
            'peserta' => (string) ($this->participants ?: 'Tim Aptika'),
            'content' => "{$waktu} - {$this->title}",
            'sender' => (string) ($this->sender ?: 'Admin Web'),
            'source' => (string) ($this->source ?: 'Database'),
            'scheduleFor' => (string) ($this->schedule_for ?: 'Besok 07:00 WIB'),
            'status' => (string) ($this->status ?: 'Terjadwal'),
            'createdAt' => $this->created_at ? $this->created_at->timezone('Asia/Jakarta')->format('d/m/Y, H.i.s') : '',
        ];
    }
}
