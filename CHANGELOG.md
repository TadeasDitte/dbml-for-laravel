# Changelog

## [1.1.1](https://github.com/TadeasDitte/dbml-for-laravel/compare/v1.1.0...v1.1.1) (2026-12-01)


### Bug fixes

* update repository URLs in changelog and package.json to reflect new project name ([b77508d](https://github.com/TadeasDitte/dbml-for-laravel/commit/b77508d071c52f73c11722e5cb276277d2732daa))


### Refactoring

* rename extension and update related files from 'laravel2dbml' to 'dbml-for-laravel' ([39d59ab](https://github.com/TadeasDitte/dbml-for-laravel/commit/39d59abaca7b98d7e6c870b9433606934a91f95c))
* updated readme and added icon to package.json ([e7dd0aa](https://github.com/TadeasDitte/dbml-for-laravel/commit/e7dd0aa9e6d93bb86b24c05c38d7e08d6e7f0c16))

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
