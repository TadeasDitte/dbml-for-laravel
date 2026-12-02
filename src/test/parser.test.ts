import * as assert from 'assert';
import { test } from 'node:test';
import { renderDbml } from '../dbml';
import { pluralize, snake, tableForModel } from '../inflector';
import { extractUpBody, parseMigration, phpDefaultToDbml } from '../parser';
import { buildSchema } from '../schema';
import { splitArgs, splitStatements, stringValue, stripComments } from '../php';

function migration(body: string): string {
  return `<?php
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;
return new class extends Migration {
    public function up(): void
    {
${body}
    }
    public function down(): void
    {
        Schema::dropIfExists('should_be_ignored');
    }
};`;
}

function schemaFor(body: string) {
  return buildSchema([{ name: 'test.php', contents: migration(body) }]);
}

function table(body: string, name = 'things') {
  const { schema } = schemaFor(body);
  const found = schema.tables.find((item) => item.name === name);
  assert.ok(found, `table ${name} was not produced`);
  return found;
}

// --- scanning -------------------------------------------------------------

test('stripComments removes comments but keeps string literals and offsets', () => {
  const source = "a; // note\n$x = '// not a comment'; /* gone */ b;";
  const stripped = stripComments(source);
  assert.ok(stripped.includes("'// not a comment'"));
  assert.ok(!stripped.includes('note'));
  assert.ok(!stripped.includes('gone'));
  assert.strictEqual(stripped.length, source.length);
});

test('splitArgs respects nesting and strings', () => {
  assert.deepStrictEqual(splitArgs("'a', ['b', 'c'], f(1, 2)"), ["'a'", "['b', 'c']", 'f(1, 2)']);
  assert.deepStrictEqual(splitArgs("'has, comma'"), ["'has, comma'"]);
});

test('splitStatements ignores semicolons inside closures', () => {
  const parts = splitStatements("a(function () { b(); c(); }); d();");
  assert.strictEqual(parts.length, 2);
});

test('stringValue unescapes both quote styles', () => {
  assert.strictEqual(stringValue("'it\\'s'"), "it's");
  assert.strictEqual(stringValue('"a\\nb"'), 'a\nb');
  assert.strictEqual(stringValue('$variable'), undefined);
});

test('extractUpBody picks up() and not down()', () => {
  const body = extractUpBody(migration("        Schema::create('x', function ($t) {});"));
  assert.ok(body);
  assert.ok(body.includes("'x'"));
  assert.ok(!body.includes('should_be_ignored'));
});

// --- inflector ------------------------------------------------------------

test('pluralize handles regular, irregular and compound names', () => {
  assert.strictEqual(pluralize('user'), 'users');
  assert.strictEqual(pluralize('category'), 'categories');
  assert.strictEqual(pluralize('person'), 'people');
  assert.strictEqual(pluralize('blog_post'), 'blog_posts');
  assert.strictEqual(pluralize('address'), 'addresses');
  assert.strictEqual(pluralize('company'), 'companies');
  assert.strictEqual(pluralize('status'), 'statuses');
  assert.strictEqual(pluralize('users'), 'users');
  assert.strictEqual(pluralize('equipment'), 'equipment');
});

test('snake and tableForModel mirror Laravel conventions', () => {
  assert.strictEqual(snake('BlogPost'), 'blog_post');
  assert.strictEqual(snake('HTTPRequest'), 'http_request');
  assert.strictEqual(tableForModel('App\\Models\\BlogPost'), 'blog_posts');
});

// --- columns --------------------------------------------------------------

test('id() becomes an auto-incrementing primary key', () => {
  const column = table("Schema::create('things', fn (Blueprint $t) => $t->id());").columns[0];
  assert.deepStrictEqual(
    { name: column.name, type: column.type, primary: column.primary, increment: column.increment },
    { name: 'id', type: 'bigint unsigned', primary: true, increment: true },
  );
});

test('string lengths, nullability and defaults are carried across', () => {
  const found = table(`Schema::create('things', function (Blueprint $t) {
      $t->string('a');
      $t->string('b', 64)->nullable();
      $t->string('c')->default('x');
      $t->integer('d')->default(7);
      $t->boolean('e')->default(true);
      $t->text('f')->nullable(false);
  });`);
  const byName = Object.fromEntries(found.columns.map((column) => [column.name, column]));
  assert.strictEqual(byName.a.type, 'varchar(255)');
  assert.strictEqual(byName.b.type, 'varchar(64)');
  assert.strictEqual(byName.b.nullable, true);
  assert.strictEqual(byName.c.default, "'x'");
  assert.strictEqual(byName.d.default, '7');
  assert.strictEqual(byName.e.default, 'true');
  assert.strictEqual(byName.f.nullable, false);
});

test('named arguments are understood', () => {
  const found = table("Schema::create('things', fn ($t) => $t->string(column: 'a', length: 32));");
  assert.strictEqual(found.columns[0].type, 'varchar(32)');
});

test('timestamps, softDeletes and rememberToken expand to real columns', () => {
  const found = table(`Schema::create('things', function (Blueprint $t) {
      $t->timestamps();
      $t->softDeletes();
      $t->rememberToken();
  });`);
  assert.deepStrictEqual(
    found.columns.map((column) => column.name),
    ['created_at', 'updated_at', 'deleted_at', 'remember_token'],
  );
  assert.ok(found.columns.every((column) => column.nullable));
});

test('morphs adds both columns and a composite index', () => {
  const found = table("Schema::create('things', fn ($t) => $t->nullableMorphs('owner'));");
  assert.deepStrictEqual(found.columns.map((c) => c.name), ['owner_type', 'owner_id']);
  assert.ok(found.columns.every((column) => column.nullable));
  assert.deepStrictEqual(found.indexes[0].columns, ['owner_type', 'owner_id']);
});

test('enum columns produce a DBML enum', () => {
  const { schema } = schemaFor("Schema::create('things', fn ($t) => $t->enum('state', ['a', 'b']));");
  assert.deepStrictEqual(schema.enums, [{ name: 'things_state', values: ['a', 'b'] }]);
  assert.strictEqual(schema.tables[0].columns[0].type, 'things_state');
});

test('enum columns render inline by default', () => {
  const { schema } = schemaFor(
    "Schema::create('npcs', fn ($t) => $t->enum('status', ['alive', 'dead', 'unknown'])->default('unknown'));",
  );
  const dbml = renderDbml(schema);
  assert.ok(!dbml.includes('Enum '), `unexpected Enum block in:\n${dbml}`);
  assert.ok(
    dbml.includes("status \"enum('alive','dead','unknown')\" [not null, default: 'unknown']"),
    dbml,
  );
});

test('enumStyle block keeps the named Enum block', () => {
  const { schema } = schemaFor(
    "Schema::create('npcs', fn ($t) => $t->enum('status', ['alive', 'dead'])->default('alive'));",
  );
  const dbml = renderDbml(schema, { enumStyle: 'block' });
  assert.ok(dbml.includes('Enum npcs_status {\n  alive\n  dead\n}'), dbml);
  assert.ok(dbml.includes("status npcs_status [not null, default: 'alive']"), dbml);
});

test('enum columns with unreadable values do not reference a missing enum', () => {
  const { schema, diagnostics } = schemaFor(
    "Schema::create('npcs', fn ($t) => $t->enum('status', NpcStatus::values())->default('unknown'));",
  );
  assert.deepStrictEqual(schema.enums, []);
  assert.strictEqual(schema.tables[0].columns[0].type, 'enum');
  assert.ok(diagnostics.some((item) => /allowed values for `npcs.status`/.test(item.message)), 'no diagnostic');
  for (const style of ['inline', 'block'] as const) {
    const dbml = renderDbml(schema, { enumStyle: style });
    assert.ok(dbml.includes('status "enum" [not null'), dbml);
  }
});

test('a later enum change without readable values keeps the known values', () => {
  const { schema } = buildSchema([
    { name: 'a.php', contents: migration("Schema::create('npcs', fn ($t) => $t->enum('status', ['alive', 'dead']));") },
    { name: 'b.php', contents: migration("Schema::table('npcs', fn ($t) => $t->enum('status', NpcStatus::values())->nullable()->change());") },
  ]);
  assert.deepStrictEqual(schema.enums, [{ name: 'npcs_status', values: ['alive', 'dead'] }]);
  assert.ok(renderDbml(schema).includes("status \"enum('alive','dead')\" [null]"), renderDbml(schema));
});

test('unused enums are not emitted', () => {
  const { schema } = schemaFor(`Schema::create('things', function ($t) {
      $t->enum('state', ['a']);
      $t->dropColumn('state');
  });`);
  assert.deepStrictEqual(schema.enums, []);
});

test('phpDefaultToDbml maps PHP literals and expressions', () => {
  assert.strictEqual(phpDefaultToDbml('null'), 'null');
  assert.strictEqual(phpDefaultToDbml('false'), 'false');
  assert.strictEqual(phpDefaultToDbml('1.5'), '1.5');
  assert.strictEqual(phpDefaultToDbml("'a'"), "'a'");
  assert.strictEqual(phpDefaultToDbml("DB::raw('CURRENT_TIMESTAMP')"), '`CURRENT_TIMESTAMP`');
  assert.strictEqual(phpDefaultToDbml("'it\\'s'"), "'it\\'s'");
});

// --- keys and indexes -----------------------------------------------------

test('constrained() guesses the referenced table from the column name', () => {
  const found = table("Schema::create('things', fn ($t) => $t->foreignId('user_id')->constrained());");
  assert.deepStrictEqual(found.foreignKeys, []);
  const { schema } = schemaFor(`Schema::create('users', fn ($t) => $t->id());
    Schema::create('things', fn ($t) => $t->foreignId('user_id')->constrained()->cascadeOnDelete());`);
  const things = schema.tables.find((item) => item.name === 'things')!;
  assert.deepStrictEqual(things.foreignKeys, [{
    columns: ['user_id'], refTable: 'users', refColumns: ['id'], onDelete: 'cascade', onUpdate: undefined,
  }]);
});

test('explicit foreign()->references()->on() is read', () => {
  const { schema } = schemaFor(`Schema::create('authors', fn ($t) => $t->id());
    Schema::create('things', function (Blueprint $t) {
      $t->unsignedBigInteger('writer');
      $t->foreign('writer')->references('id')->on('authors')->onDelete('set null')->onUpdate('cascade');
  });`);
  const things = schema.tables.find((item) => item.name === 'things')!;
  assert.strictEqual(things.columns[0].type, 'bigint unsigned');
  assert.deepStrictEqual(things.foreignKeys[0], {
    columns: ['writer'], refTable: 'authors', refColumns: ['id'], onDelete: 'set null', onUpdate: 'cascade',
  });
});

test('refs to tables outside the schema are dropped', () => {
  const { schema, diagnostics } = schemaFor(
    "Schema::create('things', fn ($t) => $t->foreignId('ghost_id')->constrained());",
  );
  assert.deepStrictEqual(schema.tables[0].foreignKeys, []);
  assert.ok(diagnostics.some((item) => item.message.includes('ghost')));
});

test('composite primary keys land in the indexes block', () => {
  const found = table(`Schema::create('things', function (Blueprint $t) {
      $t->foreignId('a_id');
      $t->foreignId('b_id');
      $t->primary(['a_id', 'b_id']);
  });`);
  assert.ok(found.indexes.some((index) => index.primary && index.columns.length === 2));
  assert.ok(found.columns.every((column) => !column.primary));
});

test('inferRelationships only links columns with a matching table', () => {
  const files = [{
    name: 'a.php',
    contents: migration(`Schema::create('users', fn ($t) => $t->id());
      Schema::create('things', function (Blueprint $t) {
        $t->id();
        $t->foreignId('user_id');
        $t->foreignId('ghost_id');
      });`),
  }];
  const linked = buildSchema(files, { inferRelationships: true }).schema
    .tables.find((item) => item.name === 'things')!;
  assert.deepStrictEqual(
    linked.foreignKeys.map((fk) => [fk.columns[0], fk.refTable]),
    [['user_id', 'users']],
  );
  const bare = buildSchema(files).schema.tables.find((item) => item.name === 'things')!;
  assert.deepStrictEqual(bare.foreignKeys, []);
});

// --- later migrations -----------------------------------------------------

test('later migrations add, change, rename and drop columns', () => {
  const files = [
    {
      name: '2024_01_01_000000_create.php',
      contents: migration(`Schema::create('things', function (Blueprint $t) {
        $t->id();
        $t->string('old_name', 10);
        $t->integer('doomed');
      });`),
    },
    {
      name: '2024_02_01_000000_alter.php',
      contents: migration(`Schema::table('things', function (Blueprint $t) {
        $t->string('old_name', 200)->nullable()->change();
        $t->renameColumn('old_name', 'new_name');
        $t->dropColumn('doomed');
        $t->json('extra')->nullable();
      });`),
    },
  ];
  const found = buildSchema(files).schema.tables[0];
  assert.deepStrictEqual(found.columns.map((column) => column.name), ['id', 'new_name', 'extra']);
  assert.strictEqual(found.columns[1].type, 'varchar(200)');
  assert.strictEqual(found.columns[1].nullable, true);
});

test('dropped tables disappear and renames follow their refs', () => {
  const files = [
    {
      name: '1.php',
      contents: migration(`Schema::create('old_name', fn ($t) => $t->id());
        Schema::create('refs', fn ($t) => $t->foreignId('old_name_id')->constrained('old_name'));
        Schema::create('temp', fn ($t) => $t->id());`),
    },
    {
      name: '2.php',
      contents: migration(`Schema::rename('old_name', 'new_name');
        Schema::dropIfExists('temp');`),
    },
  ];
  const { schema } = buildSchema(files);
  assert.deepStrictEqual(schema.tables.map((item) => item.name).sort(), ['new_name', 'refs']);
  assert.strictEqual(schema.tables.find((item) => item.name === 'refs')!.foreignKeys[0].refTable, 'new_name');
});

test('dropConstrainedForeignId removes the ref and the column', () => {
  const files = [{
    name: '1.php',
    contents: migration(`Schema::create('users', fn ($t) => $t->id());
      Schema::create('things', fn ($t) => $t->foreignId('user_id')->constrained());
      Schema::table('things', fn ($t) => $t->dropConstrainedForeignId('user_id'));`),
  }];
  const found = buildSchema(files).schema.tables.find((item) => item.name === 'things')!;
  assert.deepStrictEqual(found.columns, []);
  assert.deepStrictEqual(found.foreignKeys, []);
});

test('excludeTables supports wildcards', () => {
  const files = [{
    name: '1.php',
    contents: migration(`Schema::create('migrations', fn ($t) => $t->id());
      Schema::create('cache_locks', fn ($t) => $t->id());
      Schema::create('users', fn ($t) => $t->id());`),
  }];
  const { schema } = buildSchema(files, { excludeTables: ['migrations', 'cache_*'] });
  assert.deepStrictEqual(schema.tables.map((item) => item.name), ['users']);
});

// --- rendering ------------------------------------------------------------

test('renderDbml quotes multi-word types and reserved identifiers', () => {
  const { schema } = schemaFor(`Schema::create('things', function (Blueprint $t) {
      $t->id();
      $t->string('default');
  });`);
  const dbml = renderDbml(schema);
  assert.ok(dbml.includes('"bigint unsigned"'), dbml);
  assert.ok(dbml.includes('"default"'), dbml);
});

test('the down() side is never read', () => {
  const { actions } = parseMigration(migration("Schema::create('things', fn ($t) => $t->id());"));
  assert.deepStrictEqual(actions.map((action) => action.kind), ['createTable']);
});

test('a chain does not run on into the next statement', () => {
  const { schema, diagnostics } = schemaFor(`Schema::create('a', function (Blueprint $t) {
      $t->id();
  });
  Schema::connection('tenant')->create('b', function (Blueprint $t) {
      $t->id();
      $t->string('only_here');
  });`);
  assert.deepStrictEqual(schema.tables.map((item) => item.name), ['a', 'b']);
  assert.deepStrictEqual(schema.tables[0].columns.map((column) => column.name), ['id']);
  assert.deepStrictEqual(schema.tables[1].columns.map((column) => column.name), ['id', 'only_here']);
  assert.deepStrictEqual(diagnostics, []);
});

test('statements inside if blocks are still read', () => {
  const { schema } = schemaFor(`Schema::create('a', fn (Blueprint $t) => $t->id());
  if (Schema::hasTable('a')) {
      Schema::table('a', function (Blueprint $t) {
          $t->string('added');
      });
  }`);
  assert.deepStrictEqual(schema.tables[0].columns.map((column) => column.name), ['id', 'added']);
});
