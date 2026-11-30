<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('wa_schedule_activity_logs')) {
            Schema::create('wa_schedule_activity_logs', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('schedule_id')->nullable()->index();
                $table->string('action', 24);
                $table->string('actor_phone', 64)->nullable();
                $table->string('actor_name', 120)->nullable();
                $table->string('source', 120)->nullable();
                $table->json('before_data')->nullable();
                $table->json('after_data')->nullable();
                $table->timestamp('restored_at')->nullable();
                $table->timestamp('created_at')->useCurrent()->index();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('wa_schedule_activity_logs');
    }
};
