# Changelog

## [1.2.0](https://github.com/TadeasDitte/dbml-for-laravel/compare/v1.1.0...v1.2.0) (2026-12-11)


### Features

* per project configs ([a5235ff](https://github.com/TadeasDitte/dbml-for-laravel/commit/a5235fffee70e8bbcf7922189f9410c9b8522206))

## [1.1.0](https://github.com/TadeasDitte/dbml-for-laravel/compare/v1.0.1...v1.1.0) (2026-12-02)


### Features

* add enumStyle option for DBML generation and update related functionality ([ac36631](https://github.com/TadeasDitte/dbml-for-laravel/commit/ac3663148c2b68ae2f6f6245fba967ddf46af055))

## [1.0.1](https://github.com/TadeasDitte/dbml-for-laravel/compare/v1.0.0...v1.0.1) (2026-12-02)


### Bug fixes

* update vsce to support oidc ([9e6fd39](https://github.com/TadeasDitte/dbml-for-laravel/commit/9e6fd39abf33e6739227eb52d87995f6240d18d3))

## 1.0.0 (2026-12-02)


### Features

* initial release ([c7d7efd](https://github.com/TadeasDitte/dbml-for-laravel/commit/c7d7efd699e091fb6c861059b5e085f86fa091e7))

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
