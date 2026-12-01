import * as path from 'path';
import * as vscode from 'vscode';
import { GenerateError, GenerateResult, generate, renderOnly } from './generate';
import { BuildOptions } from './schema';
import { RenderOptions } from './dbml';
import { Diagnostic } from './types';

let output: vscode.OutputChannel;

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('Laravel to DBML');
  context.subscriptions.push(output);

  context.subscriptions.push(
    vscode.commands.registerCommand('laravel2dbml.generate', () => runGenerate()),
    vscode.commands.registerCommand('laravel2dbml.generateTo', () => runGenerateTo()),
    vscode.commands.registerCommand('laravel2dbml.preview', () => runPreview()),
    vscode.workspace.onDidSaveTextDocument((document) => onSave(document)),
  );
}

export function deactivate(): void {
  // Nothing to tear down; the output channel is disposed with the context.
}

interface Resolved {
  folder: vscode.WorkspaceFolder;
  migrationsPath: string;
  outputFolder: string;
  outputFileName: string;
  build: BuildOptions;
  render: RenderOptions;
  noteSource: boolean;
  openAfterGenerate: boolean;
}

function config(folder: vscode.WorkspaceFolder): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('laravel2dbml', folder.uri);
}

/** Resolve a possibly-relative setting against the workspace folder. */
function resolvePath(folder: vscode.WorkspaceFolder, value: string): string {
  return path.isAbsolute(value) ? value : path.join(folder.uri.fsPath, value);
}

/** True when `target` sits inside the workspace folder. */
function isInside(folder: vscode.WorkspaceFolder, target: string): boolean {
  const relative = path.relative(folder.uri.fsPath, target);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** Workspace-relative path when that reads well, absolute otherwise. */
function displayPath(folder: vscode.WorkspaceFolder, target: string): string {
  return isInside(folder, target) ? path.relative(folder.uri.fsPath, target) : target;
}

async function pickFolder(): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    vscode.window.showErrorMessage('Laravel to DBML: open a folder or workspace first.');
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

async function resolveOptions(): Promise<Resolved | undefined> {
  const folder = await pickFolder();
  if (!folder) {
    return undefined;
  }
  const settings = config(folder);
  return {
    folder,
    migrationsPath: resolvePath(folder, settings.get<string>('migrationsPath', 'database/migrations')),
    outputFolder: resolvePath(folder, settings.get<string>('outputFolder', 'dbml')),
    outputFileName: settings.get<string>('outputFileName', 'schema.dbml') || 'schema.dbml',
    build: {
      excludeTables: settings.get<string[]>('excludeTables', ['migrations']),
      inferRelationships: settings.get<boolean>('inferRelationships', false),
      sortTables: settings.get<'migration' | 'alphabetical'>('sortTables', 'migration'),
    },
    render: {
      projectName: settings.get<string>('projectName', '') || folder.name,
      databaseType: settings.get<string>('databaseType', 'MySQL'),
      includeIndexes: settings.get<boolean>('includeIndexes', true),
      includeTableGroups: settings.get<boolean>('includeTableGroups', false),
    },
    noteSource: settings.get<boolean>('noteSource', true),
    openAfterGenerate: settings.get<boolean>('openAfterGenerate', false),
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
      vscode.window.showErrorMessage(`Laravel to DBML: ${error.message}`);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(`Laravel to DBML: generation failed - ${message}`);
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

  const shown = displayPath(resolved.folder, target);
  const answer = await vscode.window.showInformationMessage(
    `Save ${shown} as the default output folder for this project?`,
    'Save as default',
    'Not now',
  );
  if (answer === 'Save as default') {
    await config(resolved.folder).update('outputFolder', shown, vscode.ConfigurationTarget.WorkspaceFolder);
  }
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
    vscode.window.showErrorMessage(`Laravel to DBML: ${message}`);
  }
}

function report(result: GenerateResult, resolved: Resolved, silent: boolean): void {
  logDiagnostics(result.diagnostics);
  const where = displayPath(resolved.folder, result.outputPath);
  const summary = `${result.tableCount} table${result.tableCount === 1 ? '' : 's'}`
    + `, ${result.refCount} ref${result.refCount === 1 ? '' : 's'}`
    + (result.enumCount ? `, ${result.enumCount} enum${result.enumCount === 1 ? '' : 's'}` : '');
  output.appendLine(
    `[${new Date().toLocaleTimeString()}] Wrote ${where} from ${result.migrationCount} migrations (${summary}).`,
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
      `Laravel to DBML: wrote ${where} (${summary})`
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
  const settings = config(folder);
  if (!settings.get<boolean>('generateOnSave', false)) {
    return;
  }
  const migrations = resolvePath(folder, settings.get<string>('migrationsPath', 'database/migrations'));
  const relative = path.relative(migrations, document.uri.fsPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return;
  }
  await runGenerate(undefined, true);
}
