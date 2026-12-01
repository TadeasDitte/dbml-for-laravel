# Changelog

## [0.1.1](https://github.com/TadeasDitte/laravel2dbml/compare/v0.1.0...v0.1.1) (2026-12-01)


### Refactoring

* cleanup ([1580bd9](https://github.com/TadeasDitte/laravel2dbml/commit/1580bd9ed6614d66e4aa92dad6a2582145fe4b45))

## 0.1.0 (unreleased)

First release.

- `Laravel to DBML: Generate DBML File` writes the schema to the configured folder.
- `Laravel to DBML: Generate DBML File To Folder...` picks the folder interactively and
  can save the choice as the project default.
- `Laravel to DBML: Preview DBML (unsaved)` opens the result in an untitled editor.
- Replays every migration in order, so columns added, changed, renamed or dropped by
  later migrations are reflected in the output, as are dropped and renamed tables.
- Reads column types and modifiers, single and composite indexes, primary keys,
  `enum`/`set` columns, `morphs()` variants, `timestamps()`, `softDeletes()` and
  `rememberToken()`.
- Reads foreign keys from `constrained()`, `foreign()->references()->on()` and the
  `cascadeOnDelete()` family, and can optionally infer refs from `*_id` column names.
- Optional regenerate-on-save, table groups, and a standalone `laravel2dbml` CLI.
