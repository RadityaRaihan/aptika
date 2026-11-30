<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('schedules')) {
            Schema::table('schedules', function (Blueprint $table) {
                if (!Schema::hasColumn('schedules', 'deleted_at')) {
                    $table->softDeletes();
                }
                if (!Schema::hasColumn('schedules', 'deleted_by_phone')) {
                    $table->string('deleted_by_phone', 64)->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('schedules')) {
            Schema::table('schedules', function (Blueprint $table) {
                if (Schema::hasColumn('schedules', 'deleted_by_phone')) {
                    $table->dropColumn('deleted_by_phone');
                }
                if (Schema::hasColumn('schedules', 'deleted_at')) {
                    $table->dropSoftDeletes();
                }
            });
        }
    }
};
