<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('wa_authorized_numbers')) {
            Schema::create('wa_authorized_numbers', function (Blueprint $table) {
                $table->id();
                $table->string('phone', 32)->unique()->comment('Normalized to 62xxx');
                $table->string('lid', 64)->nullable()->index()->comment('Baileys @lid identifier if available');
                $table->string('name', 120);
                $table->string('role', 32)->default('koordinator')->comment('admin | koordinator');
                $table->unsignedBigInteger('user_id')->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('wa_authorized_numbers');
    }
};
