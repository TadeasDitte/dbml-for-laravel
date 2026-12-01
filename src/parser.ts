/**
 * Turns Laravel migration source into an ordered list of schema actions.
 * Only the `up()` side of a migration is read.
 */

import {
  Call, argAt, arrayValues, isStringLiteral, matchBracket, parseChain, skipString,
  splitArgs, splitStatements, stringValue, stripComments, stripNamedArg,
} from './php';
import { pluralize, snake, tableForModel } from './inflector';
import { Column, ForeignKey, Index, RefAction } from './types';

export type Action =
  | { kind: 'createTable'; table: string; statements: Statement[] }
  | { kind: 'alterTable'; table: string; statements: Statement[] }
  | { kind: 'dropTable'; table: string }
  | { kind: 'renameTable'; from: string; to: string };

export type Statement =
  | { kind: 'column'; column: Column; enumValues?: string[] }
  | { kind: 'index'; index: Index }
  | { kind: 'foreignKey'; foreignKey: ForeignKey }
  | { kind: 'dropColumns'; names: string[] }
  | { kind: 'renameColumn'; from: string; to: string }
  | { kind: 'dropIndex'; name?: string; columns: string[]; unique: boolean; primary: boolean }
  | { kind: 'dropForeign'; name?: string; columns: string[] }
  | { kind: 'tableNote'; note: string }
  | { kind: 'changeColumn'; column: Column; enumValues?: string[] }
  | { kind: 'unsupported'; source: string };

export interface ParseResult {
  actions: Action[];
  warnings: string[];
}

/** Parse one migration file. */
export function parseMigration(source: string): ParseResult {
  const clean = stripComments(source);
  const body = extractUpBody(clean) ?? clean;
  return parseSchemaCalls(body);
}

/**
 * Body of the `up()` method. Handles `public function up(): void`,
 * anonymous-class migrations and the old class-based style alike.
 */
export function extractUpBody(source: string): string | undefined {
  const pattern = /function\s+up\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const parenAt = source.indexOf('(', match.index);
    const parenEnd = matchBracket(source, parenAt);
    if (parenEnd === -1) {
      continue;
    }
    const braceAt = source.indexOf('{', parenEnd);
    if (braceAt === -1) {
      continue;
    }
    // Guard against an abstract/interface declaration ending in `;`.
    const between = source.slice(parenEnd + 1, braceAt);
    if (between.includes(';') || between.includes('function')) {
      continue;
    }
    const braceEnd = matchBracket(source, braceAt);
    if (braceEnd === -1) {
      continue;
    }
    return source.slice(braceAt + 1, braceEnd);
  }
  return undefined;
}

function parseSchemaCalls(body: string): ParseResult {
  const actions: Action[] = [];
  const warnings: string[] = [];
  const pattern = /Schema\s*::\s*/g;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(body)) !== null) {
    const calls = parseChainFromFacade(body, match.index + match[0].length);
    if (!calls) {
      continue;
    }
    const { chain, endsAt } = calls;
    pattern.lastIndex = endsAt;

    for (const call of chain) {
      const action = actionForCall(call, body, warnings);
      if (action) {
        actions.push(action);
      }
    }
  }
  return { actions, warnings };
}

/**
 * Read `create('x', fn)` or `connection('y')->table('x', fn)` after `Schema::`.
 */
function parseChainFromFacade(body: string, from: number): { chain: Call[]; endsAt: number } | undefined {
  const nameMatch = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(body.slice(from));
  if (!nameMatch) {
    return undefined;
  }
  const openAt = from + nameMatch[0].length - 1;
  const closeAt = matchBracket(body, openAt);
  if (closeAt === -1) {
    return undefined;
  }
  const first: Call = {
    name: nameMatch[1],
    args: splitTopLevel(body.slice(openAt + 1, closeAt)),
  };
  // Bound the chain to this statement, or it would keep following `->` calls
  // into the statements that come after it.
  const endsAt = statementEnd(body, closeAt + 1);
  const chain = [first, ...parseChain(body.slice(0, endsAt), closeAt + 1)];
  return { chain, endsAt };
}

/** Offset of the `;` that ends the statement containing `from`. */
function statementEnd(body: string, from: number): number {
  let depth = 0;
  let i = from;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '\'' || ch === '"') {
      i = skipString(body, i);
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) {
        return i;
      }
      depth--;
    } else if (ch === ';' && depth === 0) {
      return i;
    }
    i++;
  }
  return body.length;
}

function splitTopLevel(text: string): string[] {
  // Closures contain commas; splitArgs respects brackets and a closure body is
  // wrapped in braces, so the closure stays in one piece.
  return splitArgs(text);
}

function actionForCall(call: Call, _body: string, warnings: string[]): Action | undefined {
  switch (call.name) {
    case 'create':
    case 'createIfNotExists': {
      const table = stringValue(argAt(call.args, 0, 'table'));
      if (!table) {
        return undefined;
      }
      return { kind: 'createTable', table, statements: parseClosure(call.args, warnings, table) };
    }
    case 'table':
    case 'whenTableHasColumn':
    case 'whenTableDoesntHaveColumn': {
      const table = stringValue(argAt(call.args, 0, 'table'));
      if (!table) {
        return undefined;
      }
      return { kind: 'alterTable', table, statements: parseClosure(call.args, warnings, table) };
    }
    case 'drop':
    case 'dropIfExists': {
      const table = stringValue(argAt(call.args, 0, 'table'));
      return table ? { kind: 'dropTable', table } : undefined;
    }
    case 'rename': {
      const from = stringValue(argAt(call.args, 0, 'from'));
      const to = stringValue(argAt(call.args, 1, 'to'));
      return from && to ? { kind: 'renameTable', from, to } : undefined;
    }
    default:
      return undefined;
  }
}

/** Pull the Blueprint closure out of a Schema::create/table argument list. */
function parseClosure(args: string[], warnings: string[], table: string): Statement[] {
  const closure = args.find((arg) => /\b(function|fn)\s*\(/.test(arg));
  if (!closure) {
    return [];
  }

  // Arrow functions have no braces: `fn (Blueprint $t) => $t->id()`.
  if (/^\s*(static\s+)?fn\s*\(/.test(closure)) {
    const openAt = closure.indexOf('(');
    const closeAt = matchBracket(closure, openAt);
    if (closeAt === -1) {
      return [];
    }
    const after = closure.slice(closeAt + 1);
    const arrowAt = after.indexOf('=>');
    if (arrowAt === -1) {
      return [];
    }
    return parseBlueprintBody(after.slice(arrowAt + 2), warnings, table);
  }

  const braceAt = closure.indexOf('{');
  if (braceAt === -1) {
    return [];
  }
  const braceEnd = matchBracket(closure, braceAt);
  const inner = closure.slice(braceAt + 1, braceEnd === -1 ? undefined : braceEnd);
  return parseBlueprintBody(inner, warnings, table);
}

/** Parse the statements inside a Blueprint closure. */
export function parseBlueprintBody(body: string, warnings: string[], table: string): Statement[] {
  const statements: Statement[] = [];
  for (const raw of splitStatements(body)) {
    const arrowAt = raw.indexOf('->');
    if (arrowAt === -1 || !/\$\w+\s*$/.test(raw.slice(0, arrowAt))) {
      // Not a `$table->...` statement (control flow, DB::statement, ...).
      if (/\bSchema\s*::/.test(raw)) {
        continue;
      }
      if (raw.trim() !== '') {
        statements.push({ kind: 'unsupported', source: raw.trim() });
      }
      continue;
    }
    const chain = parseChain(raw, arrowAt);
    if (chain.length === 0) {
      continue;
    }
    statements.push(...interpretChain(chain, warnings, table));
  }
  return statements;
}

interface ColumnSpec {
  type: string;
  primary?: boolean;
  increment?: boolean;
  nullable?: boolean;
  /** Extra columns the single call produces, e.g. `timestamps()`. */
  extra?: Array<{ name: string; type: string; nullable?: boolean }>;
  /** Index the call creates by itself, e.g. `morphs()`. */
  index?: Index;
  enumValues?: string[];
  defaultValue?: string;
  note?: string;
  /** Column name when the call names it itself. */
  name?: string;
}

const INT_TYPES: Record<string, string> = {
  integer: 'int',
  tinyInteger: 'tinyint',
  smallInteger: 'smallint',
  mediumInteger: 'mediumint',
  bigInteger: 'bigint',
};

const INCREMENTS: Record<string, string> = {
  id: 'bigint',
  increments: 'int',
  integerIncrements: 'int',
  tinyIncrements: 'tinyint',
  smallIncrements: 'smallint',
  mediumIncrements: 'mediumint',
  bigIncrements: 'bigint',
};

const SIMPLE_TYPES: Record<string, string> = {
  text: 'text',
  tinyText: 'tinytext',
  mediumText: 'mediumtext',
  longText: 'longtext',
  boolean: 'boolean',
  date: 'date',
  json: 'json',
  jsonb: 'jsonb',
  binary: 'blob',
  uuid: 'char(36)',
  ulid: 'char(26)',
  ipAddress: 'varchar(45)',
  macAddress: 'varchar(17)',
  geometry: 'geometry',
  geography: 'geography',
  point: 'point',
  lineString: 'linestring',
  polygon: 'polygon',
  geometryCollection: 'geometrycollection',
  multiPoint: 'multipoint',
  multiLineString: 'multilinestring',
  multiPolygon: 'multipolygon',
  computed: 'varchar(255)',
};

const TIME_TYPES: Record<string, string> = {
  dateTime: 'datetime',
  dateTimeTz: 'datetimetz',
  time: 'time',
  timeTz: 'timetz',
  timestamp: 'timestamp',
  timestampTz: 'timestamptz',
  year: 'year',
};

/** Translate the first call of a chain into a column spec, if it makes one. */
function columnSpec(call: Call, table: string): ColumnSpec | undefined {
  const { name: method, args } = call;

  if (INCREMENTS[method]) {
    const type = `${INCREMENTS[method]} unsigned`;
    return { type, primary: true, increment: true, name: stringValue(argAt(args, 0, 'column')) ?? 'id' };
  }

  if (INT_TYPES[method]) {
    const autoIncrement = isTruthy(argAt(args, 1, 'autoIncrement'));
    const unsigned = isTruthy(argAt(args, 2, 'unsigned'));
    const base = INT_TYPES[method];
    return {
      type: unsigned ? `${base} unsigned` : base,
      primary: autoIncrement,
      increment: autoIncrement,
    };
  }

  const unsignedInt = /^unsigned(TinyInteger|SmallInteger|MediumInteger|BigInteger|Integer)$/.exec(method);
  if (unsignedInt) {
    const key = unsignedInt[1][0].toLowerCase() + unsignedInt[1].slice(1);
    return { type: `${INT_TYPES[key]} unsigned` };
  }

  if (SIMPLE_TYPES[method]) {
    return { type: SIMPLE_TYPES[method] };
  }

  if (TIME_TYPES[method]) {
    const precision = numberArg(argAt(args, 1, 'precision'));
    const base = TIME_TYPES[method];
    return { type: precision !== undefined && base !== 'year' ? `${base}(${precision})` : base };
  }

  switch (method) {
    case 'string':
    case 'char': {
      const length = numberArg(argAt(args, 1, 'length'));
      const base = method === 'string' ? 'varchar' : 'char';
      return { type: length === undefined ? `${base}(255)` : `${base}(${length})` };
    }
    case 'decimal':
    case 'unsignedDecimal': {
      const total = numberArg(argAt(args, 1, 'total')) ?? 8;
      const places = numberArg(argAt(args, 2, 'places')) ?? 2;
      const type = `decimal(${total},${places})`;
      return { type: method === 'unsignedDecimal' ? `${type} unsigned` : type };
    }
    case 'float': {
      const precision = numberArg(argAt(args, 1, 'precision'));
      return { type: precision === undefined ? 'float' : `float(${precision})` };
    }
    case 'double':
      return { type: 'double' };
    case 'vector': {
      const dimensions = numberArg(argAt(args, 1, 'dimensions'));
      return { type: dimensions === undefined ? 'vector' : `vector(${dimensions})` };
    }
    case 'enum':
    case 'set': {
      const column = stringValue(argAt(args, 0, 'column')) ?? 'enum';
      const values = arrayValues(argAt(args, 1, 'allowed'));
      if (method === 'set') {
        return { type: 'set', note: values.length ? `set of: ${values.join(', ')}` : undefined };
      }
      return { type: `${table}_${column}`, enumValues: values };
    }
    case 'rememberToken':
      return { type: 'varchar(100)', nullable: true, name: 'remember_token' };
    case 'softDeletes':
    case 'softDeletesTz':
      return {
        type: method === 'softDeletesTz' ? 'timestamptz' : 'timestamp',
        nullable: true,
        name: stringValue(argAt(args, 0, 'column')) ?? 'deleted_at',
      };
    case 'softDeletesDatetime':
      return {
        type: 'datetime',
        nullable: true,
        name: stringValue(argAt(args, 0, 'column')) ?? 'deleted_at',
      };
    case 'timestamps':
    case 'timestampsTz':
    case 'nullableTimestamps':
    case 'datetimes': {
      const type = method === 'timestampsTz' ? 'timestamptz' : method === 'datetimes' ? 'datetime' : 'timestamp';
      return {
        type,
        nullable: true,
        name: 'created_at',
        extra: [{ name: 'updated_at', type, nullable: true }],
      };
    }
    case 'foreignId':
      return { type: 'bigint unsigned' };
    case 'foreignUuid':
      return { type: 'char(36)' };
    case 'foreignUlid':
      return { type: 'char(26)' };
    case 'foreignIdFor': {
      const model = argAt(args, 0, 'model') ?? '';
      const explicit = stringValue(argAt(args, 1, 'column'));
      const className = /([A-Za-z_][A-Za-z0-9_\\]*)\s*::\s*class/.exec(model)?.[1]
        ?? stringValue(model)
        ?? 'model';
      const base = (className.split('\\').pop() ?? className);
      const columnName = explicit ?? `${snake(base)}_id`;
      return { type: 'bigint unsigned', name: columnName };
    }
    default:
      break;
  }

  const morphs = /^(nullable)?(Uuid|Ulid)?[Mm]orphs$/.exec(method);
  if (morphs && /morphs$/i.test(method)) {
    const nullable = Boolean(morphs[1]);
    const flavour = morphs[2];
    const name = stringValue(argAt(args, 0, 'name')) ?? 'morph';
    const indexName = stringValue(argAt(args, 1, 'indexName'));
    const idType = flavour === 'Uuid' ? 'char(36)' : flavour === 'Ulid' ? 'char(26)' : 'bigint unsigned';
    return {
      type: 'varchar(255)',
      nullable,
      name: `${name}_type`,
      extra: [{ name: `${name}_id`, type: idType, nullable }],
      index: {
        columns: [`${name}_type`, `${name}_id`],
        unique: false,
        primary: false,
        name: indexName,
      },
    };
  }

  return undefined;
}

const DELETE_SHORTHANDS: Record<string, RefAction> = {
  cascadeOnDelete: 'cascade',
  restrictOnDelete: 'restrict',
  nullOnDelete: 'set null',
  noActionOnDelete: 'no action',
};

const UPDATE_SHORTHANDS: Record<string, RefAction> = {
  cascadeOnUpdate: 'cascade',
  restrictOnUpdate: 'restrict',
  noActionOnUpdate: 'no action',
};

/** Turn one `$table->...` chain into zero or more statements. */
function interpretChain(chain: Call[], warnings: string[], table: string): Statement[] {
  const head = chain[0];
  const tail = chain.slice(1);
  const out: Statement[] = [];

  // --- Structural calls that are not columns -------------------------------
  const structural = structuralStatement(head, tail, table, warnings);
  if (structural) {
    return structural;
  }

  const spec = columnSpec(head, table);
  if (!spec) {
    if (head.name !== 'engine' && head.name !== 'charset' && head.name !== 'collation'
      && head.name !== 'temporary' && head.name !== 'comment') {
      warnings.push(`Unrecognised Blueprint method \`${head.name}()\` on table \`${table}\`.`);
    }
    if (head.name === 'comment') {
      const note = stringValue(argAt(head.args, 0, 'comment'));
      if (note) {
        return [{ kind: 'tableNote', note }];
      }
    }
    return [];
  }

  const columnName = spec.name ?? stringValue(argAt(head.args, 0, 'column')) ?? head.name;
  const column: Column = {
    name: columnName,
    type: spec.type,
    nullable: spec.nullable ?? false,
    primary: spec.primary ?? false,
    increment: spec.increment ?? false,
    unique: false,
    default: spec.defaultValue,
    note: spec.note,
  };

  const foreign: Partial<ForeignKey> & { columns: string[] } = { columns: [columnName], refColumns: [] };
  let hasForeign = false;
  let isChange = false;
  const indexes: Index[] = [];
  if (spec.index) {
    indexes.push(spec.index);
  }

  for (const call of tail) {
    const { name, args } = call;
    if (DELETE_SHORTHANDS[name]) {
      foreign.onDelete = DELETE_SHORTHANDS[name];
      hasForeign = true;
      continue;
    }
    if (UPDATE_SHORTHANDS[name]) {
      foreign.onUpdate = UPDATE_SHORTHANDS[name];
      hasForeign = true;
      continue;
    }
    switch (name) {
      case 'nullable':
        column.nullable = args.length === 0 || isTruthy(argAt(args, 0, 'value'), true);
        break;
      case 'default': {
        const raw = argAt(args, 0, 'value');
        column.default = phpDefaultToDbml(raw);
        break;
      }
      case 'useCurrent':
        column.default = '`now()`';
        break;
      case 'useCurrentOnUpdate':
        column.note = appendNote(column.note, 'on update current_timestamp');
        break;
      case 'unsigned':
        if (!column.type.includes('unsigned')) {
          column.type = `${column.type} unsigned`;
        }
        break;
      case 'autoIncrement':
        column.increment = true;
        column.primary = true;
        break;
      case 'primary':
        column.primary = true;
        break;
      case 'unique':
        column.unique = true;
        break;
      case 'index': {
        const indexName = stringValue(argAt(args, 0, 'indexName'));
        indexes.push({ columns: [columnName], unique: false, primary: false, name: indexName });
        break;
      }
      case 'fulltext':
      case 'fullText':
        indexes.push({ columns: [columnName], unique: false, primary: false, kind: 'fulltext' });
        break;
      case 'spatialIndex':
        indexes.push({ columns: [columnName], unique: false, primary: false, kind: 'spatial' });
        break;
      case 'comment': {
        const note = stringValue(argAt(args, 0, 'comment'));
        if (note) {
          column.note = appendNote(column.note, note);
        }
        break;
      }
      case 'constrained': {
        hasForeign = true;
        const explicitTable = stringValue(argAt(args, 0, 'table'));
        const refColumn = stringValue(argAt(args, 1, 'column')) ?? 'id';
        foreign.refTable = explicitTable ?? guessTableFromColumn(columnName);
        foreign.refColumns = [refColumn];
        break;
      }
      case 'references': {
        hasForeign = true;
        const refs = arrayValues(argAt(args, 0, 'columns'));
        foreign.refColumns = refs.length ? refs : ['id'];
        break;
      }
      case 'on': {
        hasForeign = true;
        const onTable = stringValue(argAt(args, 0, 'table'));
        if (onTable) {
          foreign.refTable = onTable;
        }
        break;
      }
      case 'onDelete': {
        const action = refAction(stringValue(argAt(args, 0, 'action')));
        if (action) {
          foreign.onDelete = action;
          hasForeign = true;
        }
        break;
      }
      case 'onUpdate': {
        const action = refAction(stringValue(argAt(args, 0, 'action')));
        if (action) {
          foreign.onUpdate = action;
          hasForeign = true;
        }
        break;
      }
      case 'change':
        isChange = true;
        break;
      case 'storedAs':
      case 'virtualAs': {
        const expression = stringValue(argAt(args, 0, 'expression'));
        column.note = appendNote(column.note, `${name === 'storedAs' ? 'stored' : 'virtual'} generated${expression ? `: ${expression}` : ''}`);
        break;
      }
      case 'from':
      case 'startingValue':
      case 'after':
      case 'first':
      case 'charset':
      case 'collation':
      case 'invisible':
      case 'always':
      case 'persisted':
      case 'generatedAs':
      case 'nullableIf':
        break;
      default:
        warnings.push(`Unrecognised column modifier \`${name}()\` on \`${table}.${columnName}\`.`);
        break;
    }
  }

  // `foreignId()->constrained()` style columns without an explicit target.
  if ((head.name === 'foreignId' || head.name === 'foreignUuid' || head.name === 'foreignUlid'
    || head.name === 'foreignIdFor') && hasForeign && !foreign.refTable) {
    foreign.refTable = guessTableFromColumn(columnName);
  }
  if (head.name === 'foreignIdFor' && hasForeign) {
    const model = argAt(head.args, 0, 'model') ?? '';
    const className = /([A-Za-z_][A-Za-z0-9_\\]*)\s*::\s*class/.exec(model)?.[1];
    if (className) {
      foreign.refTable = stringValue(argAt(head.args, 1, 'column')) ? foreign.refTable : tableForModel(className);
    }
  }

  out.push(isChange
    ? { kind: 'changeColumn', column, enumValues: spec.enumValues }
    : { kind: 'column', column, enumValues: spec.enumValues });

  for (const extra of spec.extra ?? []) {
    out.push({
      kind: isChange ? 'changeColumn' : 'column',
      column: {
        name: extra.name,
        type: extra.type,
        nullable: extra.nullable ?? false,
        primary: false,
        increment: false,
        unique: false,
      },
    });
  }

  for (const index of indexes) {
    out.push({ kind: 'index', index });
  }

  if (hasForeign && foreign.refTable) {
    out.push({
      kind: 'foreignKey',
      foreignKey: {
        columns: foreign.columns,
        refTable: foreign.refTable,
        refColumns: foreign.refColumns?.length ? foreign.refColumns : ['id'],
        onDelete: foreign.onDelete,
        onUpdate: foreign.onUpdate,
      },
    });
  } else if (hasForeign) {
    warnings.push(`Could not work out the referenced table for \`${table}.${columnName}\`.`);
  }

  return out;
}

/** Index, key and drop statements, which do not define a column. */
function structuralStatement(
  head: Call,
  tail: Call[],
  table: string,
  warnings: string[],
): Statement[] | undefined {
  const { name: method, args } = head;

  switch (method) {
    case 'primary':
    case 'unique':
    case 'index':
    case 'fulltext':
    case 'fullText':
    case 'spatialIndex':
    case 'rawIndex': {
      const columns = arrayValues(argAt(args, 0, 'columns'));
      if (columns.length === 0) {
        return [];
      }
      const indexName = stringValue(argAt(args, 1, 'name'));
      const kind = /^(fulltext|fullText)$/.test(method)
        ? 'fulltext'
        : method === 'spatialIndex' ? 'spatial' : undefined;
      return [{
        kind: 'index',
        index: {
          columns,
          unique: method === 'unique',
          primary: method === 'primary',
          name: indexName,
          kind,
        },
      }];
    }
    case 'foreign': {
      const columns = arrayValues(argAt(args, 0, 'columns'));
      const foreign: ForeignKey = { columns, refTable: '', refColumns: ['id'] };
      for (const call of tail) {
        if (DELETE_SHORTHANDS[call.name]) {
          foreign.onDelete = DELETE_SHORTHANDS[call.name];
          continue;
        }
        if (UPDATE_SHORTHANDS[call.name]) {
          foreign.onUpdate = UPDATE_SHORTHANDS[call.name];
          continue;
        }
        switch (call.name) {
          case 'references': {
            const refs = arrayValues(argAt(call.args, 0, 'columns'));
            if (refs.length) {
              foreign.refColumns = refs;
            }
            break;
          }
          case 'on': {
            const onTable = stringValue(argAt(call.args, 0, 'table'));
            if (onTable) {
              foreign.refTable = onTable;
            }
            break;
          }
          case 'onDelete': {
            const action = refAction(stringValue(argAt(call.args, 0, 'action')));
            if (action) {
              foreign.onDelete = action;
            }
            break;
          }
          case 'onUpdate': {
            const action = refAction(stringValue(argAt(call.args, 0, 'action')));
            if (action) {
              foreign.onUpdate = action;
            }
            break;
          }
          default:
            break;
        }
      }
      if (!foreign.refTable || foreign.columns.length === 0) {
        warnings.push(`Incomplete foreign key on \`${table}\`; skipped.`);
        return [];
      }
      return [{ kind: 'foreignKey', foreignKey: foreign }];
    }
    case 'dropColumn':
    case 'dropColumns': {
      const names = args.flatMap((arg) => arrayValues(arg));
      return [{ kind: 'dropColumns', names }];
    }
    case 'dropTimestamps':
    case 'dropTimestampsTz':
      return [{ kind: 'dropColumns', names: ['created_at', 'updated_at'] }];
    case 'dropSoftDeletes':
    case 'dropSoftDeletesTz':
      return [{ kind: 'dropColumns', names: [stringValue(argAt(args, 0, 'column')) ?? 'deleted_at'] }];
    case 'dropRememberToken':
      return [{ kind: 'dropColumns', names: ['remember_token'] }];
    case 'dropMorphs': {
      const name = stringValue(argAt(args, 0, 'name')) ?? 'morph';
      return [{ kind: 'dropColumns', names: [`${name}_type`, `${name}_id`] }];
    }
    case 'renameColumn': {
      const from = stringValue(argAt(args, 0, 'from'));
      const to = stringValue(argAt(args, 1, 'to'));
      return from && to ? [{ kind: 'renameColumn', from, to }] : [];
    }
    case 'renameIndex':
      return [];
    case 'dropIndex':
    case 'dropUnique':
    case 'dropPrimary': {
      const value = argAt(args, 0, 'index');
      const columns = value && !isStringLiteral(stripNamedArg(value)) ? arrayValues(value) : [];
      const indexName = value ? stringValue(value) : undefined;
      return [{
        kind: 'dropIndex',
        name: indexName,
        columns,
        unique: method === 'dropUnique',
        primary: method === 'dropPrimary',
      }];
    }
    case 'dropForeign':
    case 'dropForeignIdFor': {
      if (method === 'dropForeignIdFor') {
        const model = argAt(args, 0, 'model') ?? '';
        const className = /([A-Za-z_][A-Za-z0-9_\\]*)\s*::\s*class/.exec(model)?.[1];
        const column = className ? `${snake(className.split('\\').pop() ?? className)}_id` : undefined;
        return [{ kind: 'dropForeign', columns: column ? [column] : [] }];
      }
      const value = argAt(args, 0, 'index');
      const columns = value && !isStringLiteral(stripNamedArg(value)) ? arrayValues(value) : [];
      return [{ kind: 'dropForeign', name: value ? stringValue(value) : undefined, columns }];
    }
    case 'dropConstrainedForeignId': {
      const column = stringValue(argAt(args, 0, 'column'));
      return column
        ? [{ kind: 'dropForeign', columns: [column] }, { kind: 'dropColumns', names: [column] }]
        : [];
    }
    case 'comment': {
      const note = stringValue(argAt(args, 0, 'comment'));
      return note ? [{ kind: 'tableNote', note }] : [];
    }
    default:
      return undefined;
  }
}

/** `user_id` -> `users`, `parent_post_id` -> `parent_posts`. */
export function guessTableFromColumn(column: string): string {
  const base = column.replace(/_(id|uuid|ulid)$/, '');
  return pluralize(base);
}

function refAction(value: string | undefined): RefAction | undefined {
  if (!value) {
    return undefined;
  }
  const normalised = value.trim().toLowerCase().replace(/_/g, ' ');
  const allowed: RefAction[] = ['cascade', 'restrict', 'set null', 'set default', 'no action'];
  return allowed.includes(normalised as RefAction) ? (normalised as RefAction) : undefined;
}

function numberArg(arg: string | undefined): number | undefined {
  if (arg === undefined) {
    return undefined;
  }
  const trimmed = stripNamedArg(arg).trim();
  return /^-?\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

function isTruthy(arg: string | undefined, fallback = false): boolean {
  if (arg === undefined) {
    return fallback;
  }
  const trimmed = stripNamedArg(arg).trim().toLowerCase();
  if (trimmed === 'true') {
    return true;
  }
  if (trimmed === 'false') {
    return false;
  }
  return fallback;
}

function appendNote(existing: string | undefined, addition: string): string {
  return existing ? `${existing}; ${addition}` : addition;
}

/** Convert a PHP default-value expression into DBML default syntax. */
export function phpDefaultToDbml(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = stripNamedArg(raw).trim();
  if (value === '') {
    return undefined;
  }
  if (/^null$/i.test(value)) {
    return 'null';
  }
  if (/^(true|false)$/i.test(value)) {
    return value.toLowerCase();
  }
  if (/^-?\d+(\.\d+)?$/.test(value)) {
    return value;
  }
  const str = stringValue(value);
  if (str !== undefined) {
    return `'${escapeSingle(str)}'`;
  }
  // DB::raw('...'), new Expression('...'), now(), function calls, constants.
  const rawInner = /^(?:DB\s*::\s*raw|new\s+Expression)\s*\(([\s\S]*)\)$/.exec(value);
  if (rawInner) {
    const inner = stringValue(rawInner[1].trim()) ?? rawInner[1].trim();
    return `\`${escapeBacktick(inner)}\``;
  }
  if (/^\[\s*\]$/.test(value) || /^array\s*\(\s*\)$/.test(value)) {
    return "'[]'";
  }
  return `\`${escapeBacktick(value)}\``;
}

function escapeSingle(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapeBacktick(value: string): string {
  return value.replace(/`/g, '');
}
