# Changelog

## [1.2.0](https://github.com/TadeasDitte/dbml-for-laravel/compare/v1.1.0...v1.2.0) (2026-12-01)


### Features

* initial release ([f146a08](https://github.com/TadeasDitte/dbml-for-laravel/commit/f146a08bd35625df26aac387c4ebd432fca0f2f6))

## [1.1.0](https://github.com/TadeasDitte/dbml-for-laravel/compare/v1.0.0...v1.1.0) (2026-12-01)


### Features

* logo ([3c50a04](https://github.com/TadeasDitte/dbml-for-laravel/commit/3c50a041e0f6214792ed1c21b7ed2e8e60c90d15))

## 0.1.0 (unreleased)

First release.

- `DBML for Laravel: Generate DBML File` writes the schema to the configured folder.
- `DBML for Laravel: Generate DBML File To Folder...` picks the folder interactively and
  can save the choice as the project default.
- `DBML for Laravel: Preview DBML (unsaved)` opens the result in an untitled editor.
- Replays every migration in order, so columns added, changed, renamed or dropped by
  later migrations are reflected in the output, as are dropped and renamed tables.
- Reads column types and modifiers, single and composite indexes, primary keys,
  `enum`/`set` columns, `morphs()` variants, `timestamps()`, `softDeletes()` and
  `rememberToken()`.
- Reads foreign keys from `constrained()`, `foreign()->references()->on()` and the
  `cascadeOnDelete()` family, and can optionally infer refs from `*_id` column names.
- Optional regenerate-on-save, table groups, and a standalone `dbml-for-laravel` CLI.
