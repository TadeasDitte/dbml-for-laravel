/** Data model shared by the parser, the schema builder and the DBML writer. */

export interface Column {
  name: string;
  /** DBML type, e.g. `varchar(255)`, `bigint unsigned`, `my_enum`. */
  type: string;
  nullable: boolean;
  primary: boolean;
  increment: boolean;
  unique: boolean;
  /** Raw DBML default, already quoted/escaped for output. */
  default?: string;
  note?: string;
  /** Name of a generated DBML enum this column refers to. */
  enumName?: string;
}

export interface Index {
  columns: string[];
  unique: boolean;
  primary: boolean;
  name?: string;
  /** e.g. `fulltext`, `spatial` - emitted as a note since DBML has no keyword. */
  kind?: string;
}

export type RefAction = 'cascade' | 'restrict' | 'set null' | 'set default' | 'no action';

export interface ForeignKey {
  /** Columns on the owning table. */
  columns: string[];
  refTable: string;
  refColumns: string[];
  onDelete?: RefAction;
  onUpdate?: RefAction;
  /** True when the target was guessed rather than written in the migration. */
  inferred?: boolean;
}

export interface Table {
  name: string;
  columns: Column[];
  indexes: Index[];
  foreignKeys: ForeignKey[];
  note?: string;
  /** Migration file the table was created in. */
  source?: string;
}

export interface EnumDef {
  name: string;
  values: string[];
}

export interface Schema {
  tables: Table[];
  enums: EnumDef[];
}

export interface Diagnostic {
  file: string;
  message: string;
}
