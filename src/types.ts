
export interface Column {
  name: string;
  type: string;
  nullable: boolean;
  primary: boolean;
  increment: boolean;
  unique: boolean;
  default?: string;
  note?: string;
  enumName?: string;
}

export interface Index {
  columns: string[];
  unique: boolean;
  primary: boolean;
  name?: string;
  kind?: string;
}

export type RefAction = 'cascade' | 'restrict' | 'set null' | 'set default' | 'no action';

export interface ForeignKey {
  columns: string[];
  refTable: string;
  refColumns: string[];
  onDelete?: RefAction;
  onUpdate?: RefAction;
  inferred?: boolean;
}

export interface Table {
  name: string;
  columns: Column[];
  indexes: Index[];
  foreignKeys: ForeignKey[];
  note?: string;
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
