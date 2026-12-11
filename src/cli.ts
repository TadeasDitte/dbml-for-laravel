#!/usr/bin/env node

import * as path from 'path';
import { LoadedConfig, loadProjectConfig, resolveConfigPath } from './config';
import { GenerateError, generate } from './generate';

interface Parsed {
  positional: string[];
  flags: Set<string>;
  configPath?: string;
  error?: string;
}

const VALUE_FLAGS = new Set(['--config']);
const KNOWN_FLAGS = new Set([
  '--help', '-h', '--infer', '--no-indexes', '--sort', '--enum-blocks', '--no-header',
  '--no-config', '--config',
]);

function parseArgs(argv: string[]): Parsed {
  const positional: string[] = [];
  const flags = new Set<string>();
  let configPath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('-')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (!KNOWN_FLAGS.has(name)) {
      return { positional, flags, error: `unknown option ${name}` };
    }
    if (!VALUE_FLAGS.has(name)) {
      flags.add(name);
      continue;
    }
    const value = eq === -1 ? argv[(i += 1)] : arg.slice(eq + 1);
    if (!value) {
      return { positional, flags, error: `${name} needs a file path` };
    }
    configPath = value;
    flags.add(name);
  }

  return { positional, flags, configPath };
}

async function main(argv: string[]): Promise<number> {
  const { positional, flags, configPath, error } = parseArgs(argv);

  if (flags.has('--help') || flags.has('-h')) {
    process.stdout.write(usage());
    return 0;
  }
  if (error) {
    process.stderr.write(`error: ${error}\n\n${usage()}`);
    return 1;
  }

  const cwd = process.cwd();
  let loaded: LoadedConfig = { config: {}, warnings: [] };
  if (!flags.has('--no-config')) {
    loaded = await loadProjectConfig(cwd, { explicitPath: configPath });
    if (configPath && !loaded.path) {
      process.stderr.write(`error: ${loaded.warnings[0] ?? `could not read ${configPath}`}\n`);
      return 1;
    }
    for (const warning of loaded.warnings) {
      process.stderr.write(`  note  ${loaded.path ?? configPath}: ${warning}\n`);
    }
    if (loaded.path) {
      process.stdout.write(`Using config ${loaded.path}\n`);
    }
  }
  const file = loaded.config;

  const migrationsPath = positional[0] !== undefined
    ? path.resolve(cwd, positional[0])
    : file.migrationsPath !== undefined
      ? resolveConfigPath(loaded, file.migrationsPath)
      : path.resolve(cwd, 'database/migrations');
  const outputFolder = positional[1] !== undefined
    ? path.resolve(cwd, positional[1])
    : file.outputFolder !== undefined
      ? resolveConfigPath(loaded, file.outputFolder)
      : path.resolve(cwd, 'dbml');
  const outputFileName = positional[2] ?? file.outputFileName ?? 'schema.dbml';

  try {
    const result = await generate({
      migrationsPath,
      outputFolder,
      outputFileName,
      projectName: file.projectName || path.basename(cwd),
      databaseType: file.databaseType ?? 'MySQL',
      excludeTables: file.excludeTables ?? ['migrations'],
      includeTableGroups: file.includeTableGroups ?? false,
      inferRelationships: flags.has('--infer') || (file.inferRelationships ?? false),
      includeIndexes: flags.has('--no-indexes') ? false : file.includeIndexes ?? true,
      sortTables: flags.has('--sort') ? 'alphabetical' : file.sortTables ?? 'migration',
      enumStyle: flags.has('--enum-blocks') ? 'block' : file.enumStyle ?? 'inline',
      noteSource: flags.has('--no-header') ? false : file.noteSource ?? true,
    });
    process.stdout.write(
      `Wrote ${result.outputPath}: ${result.tableCount} tables, ${result.refCount} refs, `
      + `${result.enumCount} enum columns, from ${result.migrationCount} migrations.\n`,
    );
    for (const item of result.diagnostics) {
      process.stderr.write(`  note  ${item.file}: ${item.message}\n`);
    }
    return 0;
  } catch (generateError) {
    if (generateError instanceof GenerateError) {
      process.stderr.write(`error: ${generateError.message}\n`);
      return 1;
    }
    throw generateError;
  }
}

function usage(): string {
  return [
    'Usage: dbml-for-laravel [migrations-dir] [output-dir] [file-name] [options]',
    '',
    'Reads dbml-for-laravel.json from the current directory or any directory above it.',
    'Paths given on the command line win over the ones in that file.',
    '',
    'Options:',
    '  --config <file>  use this config file instead of searching for one',
    '  --no-config      ignore any config file and use the defaults',
    '  --infer          also add refs for *_id columns with no explicit foreign key',
    '  --no-indexes     leave out the indexes { } blocks',
    '  --sort           sort tables alphabetically instead of by migration order',
    '  --enum-blocks    write enum columns as separate Enum blocks instead of inline types',
    '  --no-header      omit the generated-at header comment',
    '',
  ].join('\n');
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exit(1);
  },
);
