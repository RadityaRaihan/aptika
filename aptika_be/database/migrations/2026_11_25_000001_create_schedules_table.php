<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        if (!Schema::hasTable('schedules')) {
            Schema::create('schedules', function (Blueprint $table) {
                $table->id();
                $table->string('title');
                $table->date('date')->index();
                $table->time('start_time')->index();
                $table->time('end_time')->nullable();
                $table->string('waktu_label')->nullable();
                $table->text('location')->nullable();
                $table->string('participants')->nullable()->default('Tim Aptika');
                $table->text('description')->nullable();
                $table->string('sender')->nullable()->default('Admin Web');
                $table->string('source')->nullable()->default('Web Dashboard');
                $table->string('schedule_for')->nullable()->default('Besok 07:00 WIB');
                $table->string('status')->default('Terjadwal');
                $table->string('created_by_phone')->nullable();
                $table->timestamps();
            });
        }
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('schedules');
    }
};
