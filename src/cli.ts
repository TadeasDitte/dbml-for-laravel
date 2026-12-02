#!/usr/bin/env node

import * as path from 'path';
import { GenerateError, generate } from './generate';

async function main(argv: string[]): Promise<number> {
  const args = argv.filter((arg) => !arg.startsWith('--'));
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')));

  if (flags.has('--help') || flags.has('-h')) {
    process.stdout.write(usage());
    return 0;
  }

  const migrationsPath = path.resolve(args[0] ?? 'database/migrations');
  const outputFolder = path.resolve(args[1] ?? 'dbml');
  const fileName = args[2] ?? 'schema.dbml';

  try {
    const result = await generate({
      migrationsPath,
      outputFolder,
      outputFileName: fileName,
      projectName: path.basename(process.cwd()),
      databaseType: 'MySQL',
      excludeTables: ['migrations'],
      inferRelationships: flags.has('--infer'),
      includeIndexes: !flags.has('--no-indexes'),
      sortTables: flags.has('--sort') ? 'alphabetical' : 'migration',
      enumStyle: flags.has('--enum-blocks') ? 'block' : 'inline',
      noteSource: !flags.has('--no-header'),
    });
    process.stdout.write(
      `Wrote ${result.outputPath}: ${result.tableCount} tables, ${result.refCount} refs, `
      + `${result.enumCount} enum columns, from ${result.migrationCount} migrations.\n`,
    );
    for (const item of result.diagnostics) {
      process.stderr.write(`  note  ${item.file}: ${item.message}\n`);
    }
    return 0;
  } catch (error) {
    if (error instanceof GenerateError) {
      process.stderr.write(`error: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

function usage(): string {
  return [
    'Usage: dbml-for-laravel [migrations-dir] [output-dir] [file-name] [options]',
    '',
    'Options:',
    '  --infer        also add refs for *_id columns with no explicit foreign key',
    '  --no-indexes   leave out the indexes { } blocks',
    '  --sort         sort tables alphabetically instead of by migration order',
    '  --enum-blocks  write enum columns as separate Enum blocks instead of inline types',
    '  --no-header    omit the generated-at header comment',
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
