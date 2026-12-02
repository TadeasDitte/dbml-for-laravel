import { Column, EnumDef, ForeignKey, Index, Schema, Table } from './types';

export interface RenderOptions {
  projectName?: string;
  databaseType?: string;
  includeIndexes?: boolean;
  includeTableGroups?: boolean;
  enumStyle?: 'inline' | 'block';
  header?: string;
}

const RESERVED = new Set([
  'table', 'ref', 'enum', 'indexes', 'project', 'tablegroup', 'note', 'as',
  'pk', 'unique', 'increment', 'default', 'null', 'not',
]);

function ident(name: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !RESERVED.has(name.toLowerCase())) {
    return name;
  }
  return `"${name.replace(/"/g, "'")}"`;
}

function typeName(type: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*(\([A-Za-z0-9_,\s]*\))?$/.test(type)
    && !RESERVED.has(type.toLowerCase())) {
    return type;
  }
  return `"${type.replace(/"/g, "'")}"`;
}

function note(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n')}'`;
}

export function renderDbml(schema: Schema, options: RenderOptions = {}): string {
  const parts: string[] = [];

  if (options.header) {
    parts.push(options.header.replace(/^/gm, '// ').trimEnd());
  }

  if (options.projectName) {
    const lines = [`Project ${ident(options.projectName)} {`];
    if (options.databaseType) {
      lines.push(`  database_type: '${options.databaseType}'`);
    }
    lines.push(`  Note: ${note('Generated from Laravel migrations.')}`);
    lines.push('}');
    parts.push(lines.join('\n'));
  }

  const inlineEnums = options.enumStyle !== 'block'
    ? new Map(schema.enums.map((item) => [item.name, item.values] as const))
    : undefined;

  if (!inlineEnums) {
    for (const item of schema.enums) {
      parts.push(renderEnum(item));
    }
  }

  for (const table of schema.tables) {
    parts.push(renderTable(table, options, inlineEnums));
  }

  const refs = schema.tables.flatMap((table) => table.foreignKeys.map((fk) => renderRef(table, fk)));
  if (refs.length) {
    parts.push(refs.join('\n'));
  }

  if (options.includeTableGroups) {
    const groups = new Map<string, string[]>();
    for (const table of schema.tables) {
      const key = groupName(table.source);
      groups.set(key, [...(groups.get(key) ?? []), table.name]);
    }
    for (const [name, members] of groups) {
      parts.push([
        `TableGroup ${ident(name)} {`,
        ...members.map((member) => `  ${ident(member)}`),
        '}',
      ].join('\n'));
    }
  }

  return `${parts.filter((part) => part.trim() !== '').join('\n\n')}\n`;
}

function renderEnum(item: EnumDef): string {
  const lines = [`Enum ${ident(item.name)} {`];
  for (const value of item.values) {
    lines.push(`  ${ident(value)}`);
  }
  lines.push('}');
  return lines.join('\n');
}

function inlineEnum(values: string[]): string {
  return `enum(${values.map((value) => `'${value.replace(/'/g, '')}'`).join(',')})`;
}

function columnType(column: Column, inlineEnums?: Map<string, string[]>): string {
  const values = column.enumName ? inlineEnums?.get(column.enumName) : undefined;
  return typeName(values?.length ? inlineEnum(values) : column.type);
}

function renderTable(
  table: Table,
  options: RenderOptions,
  inlineEnums?: Map<string, string[]>,
): string {
  const lines = [`Table ${ident(table.name)} {`];
  const width = Math.max(0, ...table.columns.map((column) => ident(column.name).length));

  for (const column of table.columns) {
    const name = ident(column.name).padEnd(width);
    const settings = columnSettings(column, table);
    const suffix = settings.length ? ` [${settings.join(', ')}]` : '';
    lines.push(`  ${name} ${columnType(column, inlineEnums)}${suffix}`);
  }

  if (options.includeIndexes !== false) {
    const indexes = table.indexes.filter((index) => !isRedundant(index, table));
    if (indexes.length) {
      lines.push('');
      lines.push('  indexes {');
      for (const index of indexes) {
        lines.push(`    ${renderIndex(index)}`);
      }
      lines.push('  }');
    }
  }

  if (table.note) {
    lines.push('');
    lines.push(`  Note: ${note(table.note)}`);
  }

  lines.push('}');
  return lines.join('\n');
}

function isRedundant(index: Index, table: Table): boolean {
  if (index.columns.length !== 1 || index.kind) {
    return false;
  }
  const column = table.columns.find((item) => item.name === index.columns[0]);
  if (!column) {
    return false;
  }
  if (index.primary) {
    return column.primary;
  }
  if (index.unique) {
    return column.unique;
  }
  return false;
}

function columnSettings(column: Column, table: Table): string[] {
  const settings: string[] = [];
  const compositePrimary = table.indexes.some((index) => index.primary && index.columns.length > 1);
  if (column.primary && !compositePrimary) {
    settings.push('pk');
  }
  if (column.increment) {
    settings.push('increment');
  }
  if (column.unique) {
    settings.push('unique');
  }
  if (!column.nullable && !column.primary) {
    settings.push('not null');
  }
  if (column.nullable) {
    settings.push('null');
  }
  if (column.default !== undefined) {
    settings.push(`default: ${column.default}`);
  }
  if (column.note) {
    settings.push(`note: ${note(column.note)}`);
  }
  return settings;
}

function renderIndex(index: Index): string {
  const columns = index.columns.length === 1
    ? ident(index.columns[0])
    : `(${index.columns.map(ident).join(', ')})`;
  const settings: string[] = [];
  if (index.primary) {
    settings.push('pk');
  }
  if (index.unique) {
    settings.push('unique');
  }
  if (index.name) {
    settings.push(`name: '${index.name.replace(/'/g, "\\'")}'`);
  }
  if (index.kind) {
    settings.push(`note: ${note(`${index.kind} index`)}`);
  }
  const suffix = settings.length ? ` [${settings.join(', ')}]` : '';
  return `${columns}${suffix}`;
}

function renderRef(table: Table, fk: ForeignKey): string {
  const from = fk.columns.length === 1
    ? `${ident(table.name)}.${ident(fk.columns[0])}`
    : `${ident(table.name)}.(${fk.columns.map(ident).join(', ')})`;
  const to = fk.refColumns.length === 1
    ? `${ident(fk.refTable)}.${ident(fk.refColumns[0])}`
    : `${ident(fk.refTable)}.(${fk.refColumns.map(ident).join(', ')})`;

  const settings: string[] = [];
  if (fk.onDelete) {
    settings.push(`delete: ${fk.onDelete}`);
  }
  if (fk.onUpdate) {
    settings.push(`update: ${fk.onUpdate}`);
  }
  const suffix = settings.length ? ` [${settings.join(', ')}]` : '';
  const comment = fk.inferred ? ' // inferred from the column name' : '';
  return `Ref: ${from} > ${to}${suffix}${comment}`;
}

function groupName(source: string | undefined): string {
  if (!source) {
    return 'ungrouped';
  }
  return source
    .replace(/\.php$/, '')
    .replace(/^\d{4}_\d{2}_\d{2}_\d{6}_/, '')
    || 'ungrouped';
}

export const internals = { ident, typeName, inlineEnum };
