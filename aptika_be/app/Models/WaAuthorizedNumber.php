<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class WaAuthorizedNumber extends Model
{
    protected $table = 'wa_authorized_numbers';

    protected $fillable = [
        'phone',
        'lid',
        'name',
        'role',
        'user_id',
        'is_active',
    ];

    protected $casts = [
        'is_active' => 'boolean',
    ];

    /**
     * Normalisasi format nomor WA ke 62xxx
     */
    public static function normalizePhone(?string $raw): string
    {
        if (!$raw) {
            return '';
        }

        // Untuk simulasi dari Web Dashboard / Floating Widget
        if (str_contains($raw, 'web-dashboard@aptika') || str_contains($raw, 'floating-widget@aptika')) {
            return '6280000000000';
        }

        $clean = preg_replace('/@.*$/', '', trim($raw));
        $clean = preg_replace('/:[0-9]+$/', '', $clean);
        $digits = preg_replace('/[^0-9]/', '', $clean);

        if ($digits === '') {
            return '';
        }

        if (str_starts_with($digits, '0')) {
            return '62' . substr($digits, 1);
        }

        if (str_starts_with($digits, '8')) {
            return '62' . $digits;
        }

        return $digits;
    }
}
