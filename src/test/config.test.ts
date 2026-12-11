import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import {
  findConfigFile,
  loadProjectConfig,
  readConfigFile,
  resolveConfigPath,
  serializeConfig,
  stripJsonComments,
  validateConfig,
} from '../config';

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'dbml-config-'));
}

test('strips line and block comments but not the ones inside strings', () => {
  const text = `{
  // the backend lives in its own folder
  "migrationsPath": "backend/database/migrations", /* kept */
  "projectName": "http://not-a-comment/*still fine*/"
}`;
  const parsed = JSON.parse(stripJsonComments(text));
  assert.strictEqual(parsed.migrationsPath, 'backend/database/migrations');
  assert.strictEqual(parsed.projectName, 'http://not-a-comment/*still fine*/');
});

test('strips trailing commas and keeps line numbers of block comments', () => {
  assert.deepStrictEqual(JSON.parse(stripJsonComments('{"a": [1, 2,], }')), { a: [1, 2] });
  assert.strictEqual(stripJsonComments('{\n/* a\nb */\n}'), '{\n\n\n}');
});

test('an escaped quote does not end a string', () => {
  assert.deepStrictEqual(JSON.parse(stripJsonComments('{"a": "b\\"// c"}')), { a: 'b"// c' });
});

test('validates and keeps the known options', () => {
  const { config, warnings } = validateConfig({
    migrationsPath: 'backend/database/migrations',
    excludeTables: ['migrations', 'cache_*'],
    inferRelationships: true,
    enumStyle: 'block',
    sortTables: 'alphabetical',
    noteSource: false,
  });
  assert.deepStrictEqual(warnings, []);
  assert.deepStrictEqual(config, {
    migrationsPath: 'backend/database/migrations',
    excludeTables: ['migrations', 'cache_*'],
    inferRelationships: true,
    enumStyle: 'block',
    sortTables: 'alphabetical',
    noteSource: false,
  });
});

test('reports unknown keys, wrong types and bad enum values without dropping the rest', () => {
  const { config, warnings } = validateConfig({
    migrationsPath: 'db/migrations',
    migrationPath: 'typo',
    includeIndexes: 'yes',
    enumStyle: 'blocks',
    excludeTables: ['ok', 7],
  });
  assert.deepStrictEqual(config, { migrationsPath: 'db/migrations' });
  assert.strictEqual(warnings.length, 4);
  assert.ok(warnings.some((item) => item.includes('"migrationPath"')));
  assert.ok(warnings.some((item) => item.includes('"includeIndexes"')));
  assert.ok(warnings.some((item) => item.includes('"enumStyle"')));
  assert.ok(warnings.some((item) => item.includes('"excludeTables"')));
});

test('$schema is accepted and not copied into the config', () => {
  const { config, warnings } = validateConfig({ $schema: './schema.json', outputFolder: 'docs' });
  assert.deepStrictEqual(config, { outputFolder: 'docs' });
  assert.deepStrictEqual(warnings, []);
});

test('a non-object file is reported', () => {
  assert.deepStrictEqual(validateConfig([1, 2]).config, {});
  assert.strictEqual(validateConfig('nope').warnings.length, 1);
});

test('invalid JSON is reported with the file path', async () => {
  const dir = await tempDir();
  const file = path.join(dir, 'dbml-for-laravel.json');
  await fs.writeFile(file, '{ "outputFolder": }', 'utf8');
  const loaded = await readConfigFile(file);
  assert.strictEqual(loaded.path, file);
  assert.deepStrictEqual(loaded.config, {});
  assert.ok(loaded.warnings[0].includes('not valid JSON'));
});

test('finds the config file in a parent folder', async () => {
  const dir = await tempDir();
  const nested = path.join(dir, 'backend', 'database');
  await fs.mkdir(nested, { recursive: true });
  const file = path.join(dir, 'dbml-for-laravel.json');
  await fs.writeFile(file, '{ "migrationsPath": "backend/database/migrations" }', 'utf8');

  assert.strictEqual(await findConfigFile(nested), file);
  assert.strictEqual(await findConfigFile(nested, nested), undefined);
});

test('relative paths resolve against the folder holding the config file', async () => {
  const dir = await tempDir();
  await fs.mkdir(path.join(dir, 'apps'), { recursive: true });
  await fs.writeFile(
    path.join(dir, 'dbml-for-laravel.json'),
    '{ "migrationsPath": "backend/database/migrations" }',
    'utf8',
  );

  const loaded = await loadProjectConfig(path.join(dir, 'apps'));
  assert.strictEqual(loaded.baseDir, dir);
  assert.strictEqual(
    resolveConfigPath(loaded, loaded.config.migrationsPath as string),
    path.join(dir, 'backend/database/migrations'),
  );
  const absolute = path.join(dir, 'elsewhere');
  assert.strictEqual(resolveConfigPath(loaded, absolute), absolute);
});

test('a dot-prefixed name is found too, and the plain name wins', async () => {
  const dir = await tempDir();
  await fs.writeFile(path.join(dir, '.dbml-for-laravel.json'), '{ "outputFolder": "dot" }', 'utf8');
  assert.strictEqual((await loadProjectConfig(dir)).config.outputFolder, 'dot');

  await fs.writeFile(path.join(dir, 'dbml-for-laravel.json'), '{ "outputFolder": "plain" }', 'utf8');
  assert.strictEqual((await loadProjectConfig(dir)).config.outputFolder, 'plain');
});

test('an explicit path skips the search and reports a missing file', async () => {
  const dir = await tempDir();
  await fs.mkdir(path.join(dir, 'config'), { recursive: true });
  await fs.writeFile(path.join(dir, 'dbml-for-laravel.json'), '{ "outputFolder": "found" }', 'utf8');
  await fs.writeFile(path.join(dir, 'config', 'dbml.json'), '{ "outputFolder": "explicit" }', 'utf8');

  const loaded = await loadProjectConfig(dir, { explicitPath: 'config/dbml.json' });
  assert.strictEqual(loaded.config.outputFolder, 'explicit');
  assert.strictEqual(loaded.baseDir, path.join(dir, 'config'));

  const missing = await loadProjectConfig(dir, { explicitPath: 'config/nope.json' });
  assert.strictEqual(missing.path, undefined);
  assert.deepStrictEqual(missing.config, {});
});

test('no config file anywhere is not an error', async () => {
  const dir = await tempDir();
  const loaded = await loadProjectConfig(dir, { stopDir: dir });
  assert.deepStrictEqual(loaded, { config: {}, warnings: [] });
});

test('serialises in documentation order and leaves out what is not set', () => {
  const text = serializeConfig({ outputFolder: 'dbml', migrationsPath: 'backend/database/migrations' });
  assert.strictEqual(text, '{\n  "migrationsPath": "backend/database/migrations",\n  "outputFolder": "dbml"\n}\n');
  assert.deepStrictEqual(validateConfig(JSON.parse(text)).warnings, []);
});
