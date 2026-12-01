/**
 * Replays the actions from every migration, in order, to build the final
 * shape of the database - so later migrations that add, change, rename or
 * drop columns are reflected in the output.
 */

import { Action, Statement, guessTableFromColumn, parseMigration } from './parser';
import { Column, Diagnostic, EnumDef, ForeignKey, Index, Schema, Table } from './types';

export interface MigrationFile {
  /** Display name, used in diagnostics and table groups. */
  name: string;
  contents: string;
}

export interface BuildOptions {
  excludeTables?: string[];
  inferRelationships?: boolean;
  sortTables?: 'migration' | 'alphabetical';
}

export interface BuildResult {
  schema: Schema;
  diagnostics: Diagnostic[];
}

export function buildSchema(files: MigrationFile[], options: BuildOptions = {}): BuildResult {
  const tables = new Map<string, Table>();
  const enums = new Map<string, EnumDef>();
  const diagnostics: Diagnostic[] = [];

  for (const file of files) {
    let result;
    try {
      result = parseMigration(file.contents);
    } catch (error) {
      diagnostics.push({
        file: file.name,
        message: `Could not parse: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    for (const warning of result.warnings) {
      diagnostics.push({ file: file.name, message: warning });
    }
    for (const action of result.actions) {
      applyAction(action, tables, enums, file, diagnostics);
    }
  }

  let list = [...tables.values()];

  if (options.excludeTables?.length) {
    list = list.filter((table) => !matchesAny(table.name, options.excludeTables!));
  }

  const known = new Set(list.map((table) => table.name));

  if (options.inferRelationships) {
    for (const table of list) {
      inferRefs(table, known);
    }
  }

  // Drop refs that point at tables we are not emitting; dbdiagram rejects them.
  for (const table of list) {
    table.foreignKeys = table.foreignKeys.filter((fk) => {
      if (!known.has(fk.refTable)) {
        diagnostics.push({
          file: table.source ?? table.name,
          message: `Dropped ref \`${table.name}.${fk.columns.join(', ')}\` -> \`${fk.refTable}\`: that table is not in the schema.`,
        });
        return false;
      }
      const missing = fk.columns.filter((name) => !table.columns.some((col) => col.name === name));
      if (missing.length) {
        diagnostics.push({
          file: table.source ?? table.name,
          message: `Dropped ref on \`${table.name}\`: column(s) ${missing.join(', ')} do not exist.`,
        });
        return false;
      }
      return true;
    });
    table.indexes = dedupeIndexes(
      table.indexes.filter((index) => index.columns.every(
        (name) => table.columns.some((col) => col.name === name),
      )),
    );
  }

  if (options.sortTables === 'alphabetical') {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const usedEnums = new Set(
    list.flatMap((table) => table.columns.map((column) => column.enumName)).filter(Boolean) as string[],
  );

  return {
    schema: {
      tables: list,
      enums: [...enums.values()].filter((item) => usedEnums.has(item.name)),
    },
    diagnostics,
  };
}

function applyAction(
  action: Action,
  tables: Map<string, Table>,
  enums: Map<string, EnumDef>,
  file: MigrationFile,
  diagnostics: Diagnostic[],
): void {
  switch (action.kind) {
    case 'createTable': {
      const existing = tables.get(action.table);
      const table: Table = existing ?? {
        name: action.table,
        columns: [],
        indexes: [],
        foreignKeys: [],
        source: file.name,
      };
      tables.set(action.table, table);
      applyStatements(table, action.statements, enums, file, diagnostics);
      break;
    }
    case 'alterTable': {
      const table = tables.get(action.table);
      if (!table) {
        // A table altered but never created here - most likely it lives in an
        // earlier migration set. Record it so the columns are not lost.
        const created: Table = {
          name: action.table,
          columns: [],
          indexes: [],
          foreignKeys: [],
          source: file.name,
        };
        tables.set(action.table, created);
        diagnostics.push({
          file: file.name,
          message: `Table \`${action.table}\` is altered but never created in the migrations; built from the alterations alone.`,
        });
        applyStatements(created, action.statements, enums, file, diagnostics);
        break;
      }
      applyStatements(table, action.statements, enums, file, diagnostics);
      break;
    }
    case 'dropTable':
      tables.delete(action.table);
      break;
    case 'renameTable': {
      const table = tables.get(action.from);
      if (!table) {
        break;
      }
      tables.delete(action.from);
      table.name = action.to;
      tables.set(action.to, table);
      // Repoint refs that named the old table.
      for (const other of tables.values()) {
        for (const fk of other.foreignKeys) {
          if (fk.refTable === action.from) {
            fk.refTable = action.to;
          }
        }
      }
      break;
    }
    default:
      break;
  }
}

function applyStatements(
  table: Table,
  statements: Statement[],
  enums: Map<string, EnumDef>,
  file: MigrationFile,
  diagnostics: Diagnostic[],
): void {
  for (const statement of statements) {
    switch (statement.kind) {
      case 'column':
      case 'changeColumn': {
        const column = { ...statement.column };
        if (statement.enumValues?.length) {
          const name = column.type;
          enums.set(name, { name, values: statement.enumValues });
          column.enumName = name;
        }
        const at = table.columns.findIndex((item) => item.name === column.name);
        if (at === -1) {
          table.columns.push(column);
        } else {
          // `->change()` and re-declarations replace the column in place.
          table.columns[at] = { ...table.columns[at], ...column };
        }
        if (column.unique) {
          table.indexes.push({ columns: [column.name], unique: true, primary: false });
        }
        break;
      }
      case 'index':
        table.indexes.push(statement.index);
        break;
      case 'foreignKey':
        table.foreignKeys = table.foreignKeys.filter(
          (fk) => fk.columns.join(',') !== statement.foreignKey.columns.join(','),
        );
        table.foreignKeys.push(statement.foreignKey);
        break;
      case 'dropColumns':
        for (const name of statement.names) {
          table.columns = table.columns.filter((column) => column.name !== name);
          table.indexes = table.indexes.filter((index) => !index.columns.includes(name));
          table.foreignKeys = table.foreignKeys.filter((fk) => !fk.columns.includes(name));
        }
        break;
      case 'renameColumn': {
        const column = table.columns.find((item) => item.name === statement.from);
        if (!column) {
          break;
        }
        column.name = statement.to;
        for (const index of table.indexes) {
          index.columns = index.columns.map((name) => (name === statement.from ? statement.to : name));
        }
        for (const fk of table.foreignKeys) {
          fk.columns = fk.columns.map((name) => (name === statement.from ? statement.to : name));
        }
        break;
      }
      case 'dropIndex':
        table.indexes = table.indexes.filter((index) => {
          if (statement.primary) {
            return !index.primary;
          }
          if (statement.columns.length) {
            return index.columns.join(',') !== statement.columns.join(',');
          }
          if (statement.name) {
            return index.name !== statement.name;
          }
          return true;
        });
        if (statement.primary) {
          for (const column of table.columns) {
            if (column.primary && !column.increment) {
              column.primary = false;
            }
          }
        }
        if (statement.unique && statement.columns.length === 1) {
          const column = table.columns.find((item) => item.name === statement.columns[0]);
          if (column) {
            column.unique = false;
          }
        }
        break;
      case 'dropForeign':
        table.foreignKeys = table.foreignKeys.filter((fk) => {
          if (statement.columns.length) {
            return fk.columns.join(',') !== statement.columns.join(',');
          }
          if (statement.name) {
            // Laravel's convention: {table}_{columns}_foreign.
            const expected = `${table.name}_${fk.columns.join('_')}_foreign`;
            return expected !== statement.name;
          }
          return true;
        });
        break;
      case 'tableNote':
        table.note = statement.note;
        break;
      case 'unsupported':
        diagnostics.push({
          file: file.name,
          message: `Skipped a statement on \`${table.name}\` that is not a Blueprint call: ${truncate(statement.source)}`,
        });
        break;
      default:
        break;
    }
  }
}

/** Add refs for `*_id` columns that clearly point at a table we know. */
function inferRefs(table: Table, known: Set<string>): void {
  for (const column of table.columns) {
    if (!/_(id|uuid|ulid)$/.test(column.name) || column.primary) {
      continue;
    }
    if (table.foreignKeys.some((fk) => fk.columns.includes(column.name))) {
      continue;
    }
    const target = guessTableFromColumn(column.name);
    if (target === table.name || !known.has(target)) {
      continue;
    }
    const fk: ForeignKey = {
      columns: [column.name],
      refTable: target,
      refColumns: ['id'],
      inferred: true,
    };
    table.foreignKeys.push(fk);
  }
}

function dedupeIndexes(indexes: Index[]): Index[] {
  const seen = new Set<string>();
  const out: Index[] = [];
  for (const index of indexes) {
    const key = `${index.columns.join(',')}|${index.unique}|${index.primary}|${index.kind ?? ''}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(index);
  }
  return out;
}

function matchesAny(name: string, patterns: string[]): boolean {
  return patterns.some((pattern) => {
    const expression = new RegExp(`^${pattern.split('*').map(escapeRegex).join('.*')}$`, 'i');
    return expression.test(name);
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function truncate(value: string, max = 80): string {
  const single = value.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}

/** Columns that make up a table's primary key, for ref targets. */
export function primaryColumns(table: Table): Column[] {
  const flagged = table.columns.filter((column) => column.primary);
  if (flagged.length) {
    return flagged;
  }
  const composite = table.indexes.find((index) => index.primary);
  if (!composite) {
    return [];
  }
  return composite.columns
    .map((name) => table.columns.find((column) => column.name === name))
    .filter((column): column is Column => column !== undefined);
}
