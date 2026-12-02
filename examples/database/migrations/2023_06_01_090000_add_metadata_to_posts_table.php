<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            $table->json('meta')->nullable()->after('body');
            $table->string('excerpt', 500)->nullable();
            $table->dropColumn('view_count');
            $table->renameColumn('public_id', 'external_id');
        });

        Schema::table('users', function (Blueprint $table) {
            $table->string('name', 160)->change();
            $table->dropColumn(['login_count', 'balance']);
        });

        Schema::rename('taggables', 'post_tags');
    }
};
