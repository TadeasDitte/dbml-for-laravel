import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * A `dbml-for-laravel.json` file checked in next to the project it describes, so a
 * repository that keeps its migrations somewhere other than `database/migrations`
 * works for everyone who clones it, in the editor and in CI, with no local setup.
 */
export interface ProjectConfig {
  migrationsPath?: string;
  outputFolder?: string;
  outputFileName?: string;
  projectName?: string;
  databaseType?: string;
  excludeTables?: string[];
  inferRelationships?: boolean;
  includeIndexes?: boolean;
  includeTableGroups?: boolean;
  enumStyle?: 'inline' | 'block';
  sortTables?: 'migration' | 'alphabetical';
  noteSource?: boolean;
  generateOnSave?: boolean;
  openAfterGenerate?: boolean;
}

export interface LoadedConfig {
  /** Absolute path of the file the values came from, or undefined when none was found. */
  path?: string;
  /** Directory relative paths in the file are resolved against. */
  baseDir?: string;
  config: ProjectConfig;
  warnings: string[];
}

/** File names looked for, in this order, in every directory that is searched. */
export const CONFIG_FILE_NAMES = [
  'dbml-for-laravel.json',
  '.dbml-for-laravel.json',
  'dbml-for-laravel.jsonc',
  '.dbml-for-laravel.jsonc',
];

const STRING_KEYS = [
  'migrationsPath', 'outputFolder', 'outputFileName', 'projectName', 'databaseType',
] as const;

const BOOLEAN_KEYS = [
  'inferRelationships', 'includeIndexes', 'includeTableGroups', 'noteSource',
  'generateOnSave', 'openAfterGenerate',
] as const;

const ENUM_KEYS = {
  enumStyle: ['inline', 'block'],
  sortTables: ['migration', 'alphabetical'],
} as const;

const KNOWN_KEYS = new Set<string>([
  ...STRING_KEYS, ...BOOLEAN_KEYS, ...Object.keys(ENUM_KEYS), 'excludeTables', '$schema',
]);

/** Keys whose value is a path resolved against the config file's directory. */
export const PATH_KEYS: ReadonlySet<string> = new Set(['migrationsPath', 'outputFolder']);

/**
 * Strips `//` and `/* *\/` comments and trailing commas, so the file can be commented
 * like VS Code's own JSON settings. Characters inside strings are left alone.
 */
export function stripJsonComments(text: string): string {
  let out = '';
  let inString = false;
  let inLine = false;
  let inBlock = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (inLine) {
      if (char === '\n') {
        inLine = false;
        out += char;
      }
      continue;
    }
    if (inBlock) {
      if (char === '*' && next === '/') {
        inBlock = false;
        i += 1;
      } else if (char === '\n') {
        out += char;
      }
      continue;
    }
    if (inString) {
      out += char;
      if (char === '\\') {
        out += next ?? '';
        i += 1;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === '/' && next === '/') {
      inLine = true;
      i += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      inBlock = true;
      i += 1;
      continue;
    }
    out += char;
  }

  // Trailing commas, now that comments can no longer hide one.
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/** Turns the parsed JSON into a config, reporting anything it had to ignore. */
export function validateConfig(raw: unknown): { config: ProjectConfig; warnings: string[] } {
  const warnings: string[] = [];
  const config: ProjectConfig = {};

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { config, warnings: ['Expected a JSON object at the top level; the file was ignored.'] };
  }
  const input = raw as Record<string, unknown>;

  for (const key of Object.keys(input)) {
    if (!KNOWN_KEYS.has(key)) {
      warnings.push(`Unknown option "${key}" was ignored.`);
    }
  }

  for (const key of STRING_KEYS) {
    const value = input[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== 'string') {
      warnings.push(`"${key}" must be a string; the value was ignored.`);
      continue;
    }
    config[key] = value;
  }

  for (const key of BOOLEAN_KEYS) {
    const value = input[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== 'boolean') {
      warnings.push(`"${key}" must be true or false; the value was ignored.`);
      continue;
    }
    config[key] = value;
  }

  for (const [key, allowed] of Object.entries(ENUM_KEYS) as [keyof typeof ENUM_KEYS, readonly string[]][]) {
    const value = input[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== 'string' || !allowed.includes(value)) {
      warnings.push(`"${key}" must be one of ${allowed.map((item) => `"${item}"`).join(', ')}; the value was ignored.`);
      continue;
    }
    (config as Record<string, unknown>)[key] = value;
  }

  const exclude = input.excludeTables;
  if (exclude !== undefined) {
    if (!Array.isArray(exclude) || exclude.some((item) => typeof item !== 'string')) {
      warnings.push('"excludeTables" must be an array of strings; the value was ignored.');
    } else {
      config.excludeTables = exclude as string[];
    }
  }

  return { config, warnings };
}

/** Reads and validates one config file. A missing file yields an empty config. */
export async function readConfigFile(file: string): Promise<LoadedConfig> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch {
    return { config: {}, warnings: [`No config file at ${file}`] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonComments(text));
  } catch (error) {
    return {
      path: file,
      baseDir: path.dirname(file),
      config: {},
      warnings: [`${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`],
    };
  }

  const { config, warnings } = validateConfig(parsed);
  return { path: file, baseDir: path.dirname(file), config, warnings };
}

/**
 * Walks up from `startDir` looking for a config file, stopping after `stopDir`
 * (inclusive) when one is given, and at the filesystem root otherwise.
 */
export async function findConfigFile(startDir: string, stopDir?: string): Promise<string | undefined> {
  const stop = stopDir ? path.resolve(stopDir) : undefined;
  let dir = path.resolve(startDir);

  for (;;) {
    for (const name of CONFIG_FILE_NAMES) {
      const candidate = path.join(dir, name);
      try {
        const stat = await fs.stat(candidate);
        if (stat.isFile()) {
          return candidate;
        }
      } catch {
        // Keep looking.
      }
    }
    if (stop && dir === stop) {
      return undefined;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

/**
 * Finds and loads the project config for `startDir`. `explicitPath` skips the search
 * and is resolved against `startDir`; relative paths inside the file are always
 * resolved against the directory the file itself lives in.
 */
export async function loadProjectConfig(
  startDir: string,
  options: { explicitPath?: string; stopDir?: string } = {},
): Promise<LoadedConfig> {
  if (options.explicitPath) {
    const file = path.isAbsolute(options.explicitPath)
      ? options.explicitPath
      : path.join(startDir, options.explicitPath);
    return readConfigFile(file);
  }
  const found = await findConfigFile(startDir, options.stopDir);
  if (!found) {
    return { config: {}, warnings: [] };
  }
  return readConfigFile(found);
}

/** Resolves a config value that names a path, against the config file's directory. */
export function resolveConfigPath(loaded: LoadedConfig, value: string): string {
  if (path.isAbsolute(value)) {
    return value;
  }
  return path.join(loaded.baseDir ?? process.cwd(), value);
}

/** Serialises a config file, keys in the order the documentation lists them. */
export function serializeConfig(config: ProjectConfig, schemaUrl?: string): string {
  const order: (keyof ProjectConfig)[] = [
    'migrationsPath', 'outputFolder', 'outputFileName', 'projectName', 'databaseType',
    'excludeTables', 'inferRelationships', 'includeIndexes', 'includeTableGroups',
    'enumStyle', 'sortTables', 'noteSource', 'generateOnSave', 'openAfterGenerate',
  ];
  const body: Record<string, unknown> = {};
  if (schemaUrl) {
    body.$schema = schemaUrl;
  }
  for (const key of order) {
    if (config[key] !== undefined) {
      body[key] = config[key];
    }
  }
  return `${JSON.stringify(body, null, 2)}\n`;
}
