<?php

namespace Database\Seeders;

use App\Models\User;
use App\Models\WaAuthorizedNumber;
use Illuminate\Database\Seeder;

class WaAuthorizedNumberSeeder extends Seeder
{
    public function run(): void
    {
        $defaults = [
            [
                'phone' => '6280000000000',
                'lid' => 'web-dashboard@aptika',
                'name' => 'Admin Web Dashboard & Floating Widget',
                'role' => 'admin',
                'is_active' => true,
            ],
            [
                'phone' => '6281122334455',
                'lid' => null,
                'name' => 'Ahmad Fauzi (Kepala Bidang Aptika)',
                'role' => 'admin',
                'is_active' => true,
            ],
            [
                'phone' => '6281234567890',
                'lid' => null,
                'name' => 'Budi Santoso (Koordinator Tim Aptika)',
                'role' => 'koordinator',
                'is_active' => true,
            ],
        ];

        foreach ($defaults as $item) {
            WaAuthorizedNumber::updateOrCreate(
                ['phone' => $item['phone']],
                $item
            );
        }

        // Impor nomor telepon dari tabel users yang memiliki phone dan role admin
        $users = User::whereNotNull('phone')->get();
        foreach ($users as $user) {
            $norm = WaAuthorizedNumber::normalizePhone($user->phone);
            if (strlen($norm) >= 10) {
                WaAuthorizedNumber::updateOrCreate(
                    ['phone' => $norm],
                    [
                        'name' => $user->name,
                        'role' => $user->role === 'admin' ? 'admin' : 'koordinator',
                        'user_id' => $user->id,
                        'is_active' => true,
                    ]
                );
            }
        }
    }
}
