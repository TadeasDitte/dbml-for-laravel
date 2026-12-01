# Laravel to DBML

A VS Code extension that reads your Laravel migrations and writes a
[DBML](https://dbml.dbdiagram.io/) schema file into a folder you choose, ready to
paste into [dbdiagram.io](https://dbdiagram.io) or render with `@dbml/cli`.

It does not connect to your database and does not run PHP. It reads the migration
files themselves, so it works on a fresh checkout with nothing installed.

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`):

| Command | What it does |
| --- | --- |
| **Laravel to DBML: Generate DBML File** | Writes the DBML to the folder in `laravel2dbml.outputFolder`. |
| **Laravel to DBML: Generate DBML File To Folder...** | Asks for a folder, writes there, and offers to remember it as this project's default. |
| **Laravel to DBML: Preview DBML (unsaved)** | Opens the DBML in a scratch editor without writing a file. |

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `laravel2dbml.migrationsPath` | `database/migrations` | Where the migrations are. Relative to the workspace folder, or absolute. Sub-folders are included. |
| `laravel2dbml.outputFolder` | `dbml` | Folder the file is written to. Created if missing. |
| `laravel2dbml.outputFileName` | `schema.dbml` | Name of the generated file. |
| `laravel2dbml.generateOnSave` | `false` | Regenerate whenever a migration file is saved. |
| `laravel2dbml.openAfterGenerate` | `false` | Open the file after writing it. |
| `laravel2dbml.projectName` | workspace folder name | Name in the DBML `Project` block. |
| `laravel2dbml.databaseType` | `MySQL` | `database_type` in the `Project` block. |
| `laravel2dbml.excludeTables` | `["migrations"]` | Tables to leave out. `*` wildcards work, e.g. `cache_*`. |
| `laravel2dbml.inferRelationships` | `false` | Also add refs for `*_id` columns with no explicit foreign key, when a table of the matching name exists. |
| `laravel2dbml.includeIndexes` | `true` | Emit `indexes { }` blocks. |
| `laravel2dbml.includeTableGroups` | `false` | Group tables by the migration that created them. |
| `laravel2dbml.sortTables` | `migration` | `migration` keeps creation order; `alphabetical` sorts by name. |
| `laravel2dbml.noteSource` | `true` | Add the generated-at header comment. |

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
- `enum()` columns become a real DBML `Enum` named `{table}_{column}`.
- Indexes, composite indexes and composite primary keys, `fullText()` and
  `spatialIndex()` (noted, since DBML has no keyword for them).
- Foreign keys from `constrained()`, `foreign()->references()->on()`, `onDelete()` /
  `onUpdate()` and the `cascadeOnDelete()` / `nullOnDelete()` / `restrictOnDelete()`
  shorthands. `constrained()` with no argument resolves the table the way Laravel
  does, pluralising the column name with the `_id` suffix removed.
- `foreignIdFor(User::class)` resolves to `user_id` on `users`.

Anything it cannot make sense of is skipped and logged to the **Laravel to DBML**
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
npx laravel2dbml database/migrations dbml schema.dbml
```

Options: `--infer`, `--no-indexes`, `--sort`, `--no-header`.

## Development

```bash
npm install
npm run compile
npm test          # 28 unit tests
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

### One-time Marketplace setup

1. **Create the publisher.** Sign in at
   [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage)
   with a Microsoft account and choose *Create publisher*. The **ID** must equal the
   `publisher` field in `package.json` (`tadeas-ditte`) and can never be changed; the
   display name can.
2. **Set up Trusted Publishing.** Open the publisher, select *Trusted Publishing* >
   *Create*, and enter the repository owner, the repository name, and the workflow
   file name `publish.yml`. Leave *Environment* blank. On a private repository the
   workflow has to run within 48 hours of creating the policy.

No token is stored anywhere. The workflow mints a short-lived OIDC credential
(`permissions: id-token: write`, then `vsce publish --oidc`), which is why Azure
DevOps Personal Access Tokens are not needed — global PATs were retired on
2026-12-01.

### Publishing from a laptop instead

Trusted Publishing only works from CI. To publish by hand you need a Microsoft Entra
ID managed identity added to the publisher as a *Contributor*, then:

```bash
npx vsce publish --azure-credential
```

### Open VSX (optional)

VSCodium, Cursor, Windsurf and Gitpod use [Open VSX](https://open-vsx.org) rather
than the Microsoft Marketplace. Create a namespace and token there, add the token as
an `OPEN_VSX_TOKEN` repository secret, and the publish workflow picks it up
automatically. Without the secret that step is skipped.

### Before the first publish

- Add an `icon`: a PNG of at least 128×128, referenced from `package.json`. SVG is
  rejected at publish time.
- The extension `name` has to be unique across the whole Marketplace, and a name that
  has been published and removed stays reserved permanently.

## Syntax highlighting

VS Code has no built-in DBML grammar. Install any DBML extension from the
Marketplace if you want the generated file coloured.

## License

AGPL
