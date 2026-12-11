# DBML for Laravel

A VS Code extension that reads your Laravel migrations and writes a
[DBML](https://dbml.dbdiagram.io/) schema file into a folder you choose, ready to
paste into [dbdiagram.io](https://dbdiagram.io) or render with `@dbml/cli`.

It does not connect to your database and does not run PHP. It reads the migration
files themselves, so it works on a fresh checkout with nothing installed.

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`):

| Command | What it does |
| --- | --- |
| **DBML for Laravel: Generate DBML File** | Writes the DBML to the folder in `dbmlForLaravel.outputFolder`. |
| **DBML for Laravel: Generate DBML File To Folder...** | Asks for a folder, writes there, and offers to remember it as this project's default. |
| **DBML for Laravel: Preview DBML (unsaved)** | Opens the DBML in a scratch editor without writing a file. |
| **DBML for Laravel: Create Project Config File** | Writes a `dbml-for-laravel.json` holding the values currently in effect, ready to check in. |

## Per-project config

Settings live in your editor; they do not travel with the repository. When a project
keeps its migrations somewhere other than `database/migrations` — a monorepo with the
Laravel app under `backend/`, say — put a **`dbml-for-laravel.json`** in the project
instead, and everyone who clones it, plus CI through the CLI, generates the same file
with no local setup:

```jsonc
{
  // paths are relative to this file
  "migrationsPath": "backend/database/migrations",
  "outputFolder": "docs/schema",
  "outputFileName": "app.dbml",
  "excludeTables": ["migrations", "cache_*"],
  "enumStyle": "block"
}
```

Run **Create Project Config File** to get one filled in with your current values.

- Every setting below can go in the file, without the `dbmlForLaravel.` prefix. Keys
  it does not know, and values of the wrong type, are ignored and reported in the
  **DBML for Laravel** output channel rather than failing the run.
- `//` and `/* */` comments and trailing commas are allowed, as in VS Code's own JSON
  settings. The file name `.dbml-for-laravel.json` and the `.jsonc` extension work too.
- **Relative paths are resolved against the folder holding the file**, not the
  workspace folder, so a config at the repository root can point into a sub-folder.
- The file is looked for in the workspace folder and then in each folder above it, so
  opening `backend/` on its own still finds the config at the repository root.
  Sub-folders are not searched: keep the file at the root of the folder you open, or
  point `dbmlForLaravel.configFile` at it (the CLI, run from that sub-folder, finds it
  by walking up).
- **It wins over the editor settings**, being the project's own answer. Point
  `dbmlForLaravel.configFile` at a different path to use that file instead, or set
  `dbmlForLaravel.useProjectConfigFile` to `false` to ignore config files entirely.

Editing the file takes effect on the next generate — no reload.

## Settings

Each one can also be set per project in `dbml-for-laravel.json`, where the
`dbmlForLaravel.` prefix is dropped, except for the last two.

| Setting | Default | Meaning |
| --- | --- | --- |
| `dbmlForLaravel.migrationsPath` | `database/migrations` | Where the migrations are. Relative to the workspace folder, or absolute. Sub-folders are included. |
| `dbmlForLaravel.outputFolder` | `dbml` | Folder the file is written to. Created if missing. |
| `dbmlForLaravel.outputFileName` | `schema.dbml` | Name of the generated file. |
| `dbmlForLaravel.generateOnSave` | `false` | Regenerate whenever a migration file is saved. |
| `dbmlForLaravel.openAfterGenerate` | `false` | Open the file after writing it. |
| `dbmlForLaravel.projectName` | workspace folder name | Name in the DBML `Project` block. |
| `dbmlForLaravel.databaseType` | `MySQL` | `database_type` in the `Project` block. |
| `dbmlForLaravel.excludeTables` | `["migrations"]` | Tables to leave out. `*` wildcards work, e.g. `cache_*`. |
| `dbmlForLaravel.inferRelationships` | `false` | Also add refs for `*_id` columns with no explicit foreign key, when a table of the matching name exists. |
| `dbmlForLaravel.includeIndexes` | `true` | Emit `indexes { }` blocks. |
| `dbmlForLaravel.enumStyle` | `inline` | `inline` writes `enum()` values on the column; `block` declares a named `Enum` block and uses it as the column type. |
| `dbmlForLaravel.includeTableGroups` | `false` | Group tables by the migration that created them. |
| `dbmlForLaravel.sortTables` | `migration` | `migration` keeps creation order; `alphabetical` sorts by name. |
| `dbmlForLaravel.noteSource` | `true` | Add the generated-at header comment. |
| `dbmlForLaravel.useProjectConfigFile` | `true` | Read a `dbml-for-laravel.json` from the project and let it override these settings. |
| `dbmlForLaravel.configFile` | `""` | Path of the config file to read, instead of searching for one. |

All settings are per-workspace-folder, so a multi-root workspace can point each
project at its own output folder.

## How it reads your migrations

Migrations are sorted by file name, which, with Laravel's timestamp prefix, is the
order Laravel runs them, and then **replayed in order**. That matters: the output is
the final state of the schema, not a dump of the first `Schema::create` it finds.

- `Schema::create()` / `Schema::table()` / `Schema::drop()` / `Schema::rename()`,
  including behind `Schema::connection('x')->…` and inside `if` blocks.
- Only the `up()` method is read. `down()` is ignored.
- Class-based migrations, anonymous-class migrations, `function () {}` closures and
  `fn () => …` arrow closures.
- Columns added, retyped with `->change()`, renamed with `renameColumn()` or removed
  with `dropColumn()` by a later migration, plus `dropTimestamps()`,
  `dropSoftDeletes()`, `dropMorphs()` and `dropConstrainedForeignId()`.
- Column types and lengths, including `unsigned*` variants, `decimal`, `float`,
  `char`, `uuid`, `ulid`, `json`, `jsonb`, `vector`, the spatial types, and the
  helpers `id()`, `timestamps()`, `softDeletes()`, `rememberToken()` and the
  `morphs()` family.
- Modifiers: `nullable()`, `default()` (including `DB::raw()`), `unsigned()`,
  `unique()`, `index()`, `primary()`, `comment()`, `useCurrent()`, `storedAs()`,
  `virtualAs()`. Positional and named arguments both work.
- `enum()` columns keep their allowed values on the column, as
  `status "enum('alive','dead','unknown')"`. Set `dbmlForLaravel.enumStyle` to
  `block` to get a separate `Enum {table}_{column}` block instead. When the values
  cannot be read from the migration (`enum('status', Status::values())`), the column
  is written as a plain `"enum"` and the reason is reported.
- Indexes, composite indexes and composite primary keys, `fullText()` and
  `spatialIndex()` (noted, since DBML has no keyword for them).
- Foreign keys from `constrained()`, `foreign()->references()->on()`, `onDelete()` /
  `onUpdate()` and the `cascadeOnDelete()` / `nullOnDelete()` / `restrictOnDelete()`
  shorthands. `constrained()` with no argument resolves the table the way Laravel
  does, pluralising the column name with the `_id` suffix removed.
- `foreignIdFor(User::class)` resolves to `user_id` on `users`.

Anything it cannot make sense of is skipped and logged to the **DBML for Laravel**
output channel rather than silently dropped. Refs pointing at a table that is not in
the output, because it was excluded, or lives outside the migrations, are dropped
and logged, since `dbdiagram.io` rejects a ref to an unknown table.

### What it cannot do

The migrations are read as text, not executed. Columns created by code the generator
cannot see — a raw `DB::statement('ALTER TABLE …')`, a loop over a config array, a
trait or helper method that defines columns — will be missing. Those statements are
reported in the output channel.

## Standalone CLI

The same generator runs outside VS Code, which is handy in CI:

```bash
npx dbml-for-laravel                                    # reads dbml-for-laravel.json
npx dbml-for-laravel database/migrations dbml schema.dbml
```

With no arguments it looks for `dbml-for-laravel.json` in the current directory and
in each directory above it, and reports the one it used. Paths and flags given on the
command line win over the file.

Options: `--config <file>`, `--no-config`, `--infer`, `--no-indexes`, `--sort`,
`--no-header`, `--enum-blocks`.

## Development

```bash
npm install
npm run compile
npm test          # 46 unit tests
```

`npm test` relies on the shell expanding `out/test/*.test.js`, so on Windows run
`node --test` against the compiled files directly.

Press `F5` to launch an Extension Development Host; it opens the `examples/` project,
which contains migrations covering most of the Blueprint surface. To build a `.vsix`:

```bash
npm run package
```

`@vscode/vsce` needs Node 22 or newer, though the extension itself runs on the older
Node that VS Code bundles.

## Releasing

`.github/workflows/ci.yml` type-checks, tests on Node 20 and 22, and uploads a
`.vsix` artifact for every push and pull request.

`.github/workflows/publish.yml` handles releases with
[release-please](https://github.com/googleapis/release-please). Versions are never
bumped by hand: every push to `main` updates a standing *"chore(main): release
x.y.z"* pull request that accumulates the changes. Merging that PR bumps
`package.json`, writes `CHANGELOG.md`, tags the commit, and the second job then
packages the extension, attaches the `.vsix` to the GitHub release, and publishes it.

So the whole release flow is: **merge the release PR**.

Because the version comes from the commit messages, they have to follow
[Conventional Commits](https://www.conventionalcommits.org):

| Commit | Effect while below 1.0.0 |
| --- | --- |
| `fix: handle fullText on a single column` | patch — 0.1.0 to 0.1.1 |
| `feat: read Schema::rename` | minor — 0.1.0 to 0.2.0 |
| `feat!: drop the inferRelationships setting` | minor, flagged as breaking (`bump-minor-pre-major`) |
| `chore:`, `test:`, `docs:` | no release on their own |

Anything that is not a conventional commit is simply left out of the changelog.
`release-please-config.json` holds the section names and bump rules, and
`.release-please-manifest.json` records the version release-please believes is current
— keep it in step with `package.json` if you ever edit a version by hand.

`workflow_dispatch` on the same workflow has a **publish** checkbox, for shipping the
current `main` without going through a release PR.


### Open VSX (optional)

VSCodium, Cursor, Windsurf and Gitpod use [Open VSX](https://open-vsx.org) rather
than the Microsoft Marketplace. Create a namespace and token there, add the token as
an `OPEN_VSX_TOKEN` repository secret, and the publish workflow picks it up
automatically. Without the secret that step is skipped.

## Syntax highlighting

VS Code has no built-in DBML grammar. Install any DBML extension from the
Marketplace if you want the generated file coloured.

## License

AGPL 3.0

## Notice

This project is **NOT** endorsed by Laravel nor DBML
