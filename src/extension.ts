import * as path from 'path';
import * as vscode from 'vscode';
import {
  CONFIG_FILE_NAMES,
  LoadedConfig,
  ProjectConfig,
  loadProjectConfig,
  resolveConfigPath,
  serializeConfig,
} from './config';
import { GenerateError, GenerateResult, generate, renderOnly } from './generate';
import { BuildOptions } from './schema';
import { RenderOptions } from './dbml';
import { Diagnostic } from './types';

let output: vscode.OutputChannel;

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('DBML for Laravel');
  context.subscriptions.push(output);

  context.subscriptions.push(
    vscode.commands.registerCommand('dbmlForLaravel.generate', () => runGenerate()),
    vscode.commands.registerCommand('dbmlForLaravel.generateTo', () => runGenerateTo()),
    vscode.commands.registerCommand('dbmlForLaravel.preview', () => runPreview()),
    vscode.commands.registerCommand('dbmlForLaravel.createConfigFile', () => runCreateConfigFile()),
    vscode.workspace.onDidSaveTextDocument((document) => onSave(document)),
  );
}

export function deactivate(): void {}

interface Resolved {
  folder: vscode.WorkspaceFolder;
  migrationsPath: string;
  outputFolder: string;
  outputFileName: string;
  build: BuildOptions;
  render: RenderOptions;
  noteSource: boolean;
  openAfterGenerate: boolean;
  /** The project config file the values came from, when one was found and used. */
  configFile?: string;
}

function config(folder: vscode.WorkspaceFolder): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('dbmlForLaravel', folder.uri);
}

function resolvePath(folder: vscode.WorkspaceFolder, value: string): string {
  return path.isAbsolute(value) ? value : path.join(folder.uri.fsPath, value);
}

function isInside(folder: vscode.WorkspaceFolder, target: string): boolean {
  const relative = path.relative(folder.uri.fsPath, target);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function displayPath(folder: vscode.WorkspaceFolder, target: string): string {
  return isInside(folder, target) ? path.relative(folder.uri.fsPath, target) : target;
}

async function pickFolder(): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    vscode.window.showErrorMessage('DBML for Laravel: open a folder or workspace first.');
    return undefined;
  }
  if (folders.length === 1) {
    return folders[0];
  }
  const active = vscode.window.activeTextEditor?.document.uri;
  if (active) {
    const owner = vscode.workspace.getWorkspaceFolder(active);
    if (owner) {
      return owner;
    }
  }
  const picked = await vscode.window.showWorkspaceFolderPick({
    placeHolder: 'Which project should the DBML be generated from?',
  });
  return picked;
}

/**
 * Loads the `dbml-for-laravel.json` that applies to this workspace folder, searching
 * the folder and then its parents, so a repository root can configure an app that is
 * opened on its own. Returns an empty config when the feature is switched off or no
 * file exists.
 */
async function loadFolderConfig(folder: vscode.WorkspaceFolder): Promise<LoadedConfig> {
  const settings = config(folder);
  if (!settings.get<boolean>('useProjectConfigFile', true)) {
    return { config: {}, warnings: [] };
  }
  const explicitPath = settings.get<string>('configFile', '').trim() || undefined;
  const loaded = await loadProjectConfig(folder.uri.fsPath, { explicitPath });

  if (explicitPath && !loaded.path) {
    vscode.window.showWarningMessage(
      `DBML for Laravel: no config file at ${explicitPath} (dbmlForLaravel.configFile).`,
    );
    return { config: {}, warnings: [] };
  }
  for (const warning of loaded.warnings) {
    output.appendLine(`  ${loaded.path ?? explicitPath}: ${warning}`);
  }
  return loaded;
}

async function resolveOptions(target?: vscode.WorkspaceFolder): Promise<Resolved | undefined> {
  const folder = target ?? await pickFolder();
  if (!folder) {
    return undefined;
  }
  const settings = config(folder);
  const loaded = await loadFolderConfig(folder);
  const file = loaded.config;

  // The checked-in config file is the project's own answer, so it wins over the
  // editor's settings; `dbmlForLaravel.useProjectConfigFile` turns that off.
  const settingPath = (key: 'migrationsPath' | 'outputFolder', fallback: string): string =>
    file[key] !== undefined
      ? resolveConfigPath(loaded, file[key] as string)
      : resolvePath(folder, settings.get<string>(key, fallback));

  return {
    folder,
    configFile: loaded.path,
    migrationsPath: settingPath('migrationsPath', 'database/migrations'),
    outputFolder: settingPath('outputFolder', 'dbml'),
    outputFileName: file.outputFileName || settings.get<string>('outputFileName', 'schema.dbml') || 'schema.dbml',
    build: {
      excludeTables: file.excludeTables ?? settings.get<string[]>('excludeTables', ['migrations']),
      inferRelationships: file.inferRelationships ?? settings.get<boolean>('inferRelationships', false),
      sortTables: file.sortTables ?? settings.get<'migration' | 'alphabetical'>('sortTables', 'migration'),
    },
    render: {
      projectName: file.projectName || settings.get<string>('projectName', '') || folder.name,
      databaseType: file.databaseType ?? settings.get<string>('databaseType', 'MySQL'),
      includeIndexes: file.includeIndexes ?? settings.get<boolean>('includeIndexes', true),
      includeTableGroups: file.includeTableGroups ?? settings.get<boolean>('includeTableGroups', false),
      enumStyle: file.enumStyle ?? settings.get<'inline' | 'block'>('enumStyle', 'inline'),
    },
    noteSource: file.noteSource ?? settings.get<boolean>('noteSource', true),
    openAfterGenerate: file.openAfterGenerate ?? settings.get<boolean>('openAfterGenerate', false),
  };
}

async function runGenerate(overrideFolder?: string, silent = false): Promise<void> {
  const resolved = await resolveOptions();
  if (!resolved) {
    return;
  }
  const outputFolder = overrideFolder ?? resolved.outputFolder;

  try {
    const result = await generate({
      migrationsPath: resolved.migrationsPath,
      outputFolder,
      outputFileName: resolved.outputFileName,
      noteSource: resolved.noteSource,
      sourceLabel: displayPath(resolved.folder, resolved.migrationsPath),
      ...resolved.build,
      ...resolved.render,
    });
    report(result, resolved, silent);
  } catch (error) {
    if (error instanceof GenerateError) {
      vscode.window.showErrorMessage(`DBML for Laravel: ${error.message}`);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(`DBML for Laravel: generation failed - ${message}`);
    output.appendLine(`[error] ${message}`);
  }
}

async function runGenerateTo(): Promise<void> {
  const resolved = await resolveOptions();
  if (!resolved) {
    return;
  }
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    defaultUri: vscode.Uri.file(resolved.folder.uri.fsPath),
    openLabel: 'Generate DBML here',
    title: 'Choose the folder for the generated DBML file',
  });
  if (!picked || picked.length === 0) {
    return;
  }
  const target = picked[0].fsPath;
  await runGenerate(target);

  const where = resolved.configFile
    ? path.basename(resolved.configFile)
    : 'this project\'s settings';
  const shown = displayPath(resolved.folder, target);
  const answer = await vscode.window.showInformationMessage(
    `Save ${shown} as the default output folder in ${where}?`,
    'Save as default',
    'Not now',
  );
  if (answer !== 'Save as default') {
    return;
  }
  if (resolved.configFile) {
    await saveToConfigFile(resolved.configFile, 'outputFolder', relativeToConfig(resolved.configFile, target));
    return;
  }
  await config(resolved.folder).update('outputFolder', shown, vscode.ConfigurationTarget.WorkspaceFolder);
}

function relativeToConfig(configFile: string, target: string): string {
  const relative = path.relative(path.dirname(configFile), target);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    return target;
  }
  return relative.split(path.sep).join('/');
}

/**
 * Writes one value into an existing config file. The file is re-serialised, so a file
 * carrying comments is left alone and the user is told to make the change themselves.
 */
async function saveToConfigFile(
  configFile: string,
  key: keyof ProjectConfig,
  value: string,
): Promise<void> {
  const uri = vscode.Uri.file(configFile);
  const bytes = await vscode.workspace.fs.readFile(uri);
  const text = Buffer.from(bytes).toString('utf8');

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    vscode.window.showWarningMessage(
      `DBML for Laravel: could not update ${path.basename(configFile)} automatically`
      + ' (it has comments or is not valid JSON). Set'
      + ` "${key}": ${JSON.stringify(value)} there by hand.`,
    );
    return;
  }
  parsed[key] = value;
  await vscode.workspace.fs.writeFile(uri, Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`, 'utf8'));
  output.appendLine(`Set "${key}" to ${value} in ${configFile}.`);
}

/**
 * Writes a `dbml-for-laravel.json` holding the values currently in effect, so the
 * project can be configured once and shared with everyone who clones it.
 */
async function runCreateConfigFile(): Promise<void> {
  const folder = await pickFolder();
  if (!folder) {
    return;
  }
  const resolved = await resolveOptions(folder);
  if (!resolved) {
    return;
  }
  const target = vscode.Uri.file(path.join(folder.uri.fsPath, CONFIG_FILE_NAMES[0]));

  let exists = true;
  try {
    await vscode.workspace.fs.stat(target);
  } catch {
    exists = false;
  }
  if (exists) {
    const answer = await vscode.window.showWarningMessage(
      `${CONFIG_FILE_NAMES[0]} already exists in ${folder.name}. Overwrite it?`,
      { modal: true },
      'Overwrite',
    );
    if (answer !== 'Overwrite') {
      return;
    }
  }

  const draft: ProjectConfig = {
    migrationsPath: toPortable(displayPath(folder, resolved.migrationsPath)),
    outputFolder: toPortable(displayPath(folder, resolved.outputFolder)),
    outputFileName: resolved.outputFileName,
    excludeTables: resolved.build.excludeTables,
    inferRelationships: resolved.build.inferRelationships,
    includeIndexes: resolved.render.includeIndexes,
    includeTableGroups: resolved.render.includeTableGroups,
    enumStyle: resolved.render.enumStyle,
    sortTables: resolved.build.sortTables,
    noteSource: resolved.noteSource,
  };

  await vscode.workspace.fs.writeFile(target, Buffer.from(serializeConfig(draft), 'utf8'));
  output.appendLine(`Wrote ${target.fsPath}.`);
  const document = await vscode.workspace.openTextDocument(target);
  await vscode.window.showTextDocument(document, { preview: false });
}

function toPortable(value: string): string {
  return value.split(path.sep).join('/');
}

async function runPreview(): Promise<void> {
  const resolved = await resolveOptions();
  if (!resolved) {
    return;
  }
  try {
    const { dbml, diagnostics } = await renderOnly({
      migrationsPath: resolved.migrationsPath,
      ...resolved.build,
      ...resolved.render,
    });
    logDiagnostics(diagnostics);
    // `dbml` only exists as a language id when a DBML extension is installed.
    let document: vscode.TextDocument;
    try {
      document = await vscode.workspace.openTextDocument({ content: dbml, language: 'dbml' });
    } catch {
      document = await vscode.workspace.openTextDocument({ content: dbml });
    }
    await vscode.window.showTextDocument(document, { preview: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(`DBML for Laravel: ${message}`);
  }
}

function report(result: GenerateResult, resolved: Resolved, silent: boolean): void {
  logDiagnostics(result.diagnostics);
  const where = displayPath(resolved.folder, result.outputPath);
  const summary = `${result.tableCount} table${result.tableCount === 1 ? '' : 's'}`
    + `, ${result.refCount} ref${result.refCount === 1 ? '' : 's'}`
    + (result.enumCount ? `, ${result.enumCount} enum column${result.enumCount === 1 ? '' : 's'}` : '');
  output.appendLine(
    `[${new Date().toLocaleTimeString()}] Wrote ${where} from ${result.migrationCount} migrations (${summary})`
    + `${resolved.configFile ? `, configured by ${resolved.configFile}` : ''}.`,
  );

  if (resolved.openAfterGenerate) {
    void vscode.window.showTextDocument(vscode.Uri.file(result.outputPath), { preview: false });
  }
  if (silent) {
    return;
  }

  const actions = result.diagnostics.length ? ['Open file', 'Show log'] : ['Open file'];
  void vscode.window
    .showInformationMessage(
      `DBML for Laravel: wrote ${where} (${summary})`
      + (result.diagnostics.length ? ` with ${result.diagnostics.length} note(s)` : ''),
      ...actions,
    )
    .then((choice) => {
      if (choice === 'Open file') {
        void vscode.window.showTextDocument(vscode.Uri.file(result.outputPath), { preview: false });
      } else if (choice === 'Show log') {
        output.show(true);
      }
    });
}

function logDiagnostics(diagnostics: Diagnostic[]): void {
  for (const item of diagnostics) {
    output.appendLine(`  ${item.file}: ${item.message}`);
  }
}

async function onSave(document: vscode.TextDocument): Promise<void> {
  if (document.languageId !== 'php' && !document.fileName.endsWith('.php')) {
    return;
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder) {
    return;
  }
  const loaded = await loadFolderConfig(folder);
  const settings = config(folder);
  const generateOnSave = loaded.config.generateOnSave ?? settings.get<boolean>('generateOnSave', false);
  if (!generateOnSave) {
    return;
  }
  const migrations = loaded.config.migrationsPath !== undefined
    ? resolveConfigPath(loaded, loaded.config.migrationsPath)
    : resolvePath(folder, settings.get<string>('migrationsPath', 'database/migrations'));
  const relative = path.relative(migrations, document.uri.fsPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return;
  }
  await runGenerate(undefined, true);
}
