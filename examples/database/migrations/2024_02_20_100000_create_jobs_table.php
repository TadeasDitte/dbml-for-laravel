<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('jobs', function (Blueprint $table) {
            $table->bigIncrements('id');
            $table->string('queue')->index();
            $table->longText('payload');
            $table->unsignedTinyInteger('attempts');
            $table->unsignedInteger('reserved_at')->nullable();
            $table->unsignedInteger('available_at');
            $table->unsignedInteger('created_at');
        });

        Schema::create('invoices', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('team_id')->nullable();
            $table->char('currency', 3)->default('EUR');
            $table->decimal('total', 14, 4);
            $table->enum('state', ['draft', 'sent', 'paid', 'void'])->default('draft');
            $table->date('due_on');
            $table->ipAddress('issued_from')->nullable();
            $table->timestamps();

            $table->unique(['team_id', 'currency']);
        });

        Schema::table('invoices', function (Blueprint $table) {
            $table->foreign('team_id')->references('id')->on('teams')->nullOnDelete();
        });

        Schema::dropIfExists('jobs');
    }
};
