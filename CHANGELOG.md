# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/). Versioning: SemVer.

## [0.2.0] - 2026-12-29

Trimmed to the core workflow: right-click a CSV → formatted Google Sheet.

### Removed
- `import-latest`, `format`, `format-active`, `drive create-folder` and the `drive.destinationFolderId` setting.
- Crop-safety analysis, Chrome AppleScript and Downloads-folder code, `config set|init`, `macos.downloadsDirectory`, `spreadsheet.cropToData`.
- The `spreadsheets` OAuth scope and the `--profile` option: sign-in now requests only `drive.file`.
- Shortcuts documentation and the extra launchers; one launcher (`import-selected`) backs the Finder Quick Action.

### Changed
- Standard formatting is applied only to newly created sheets (freeze → font → size → auto-resize → banding); the grid is created at data size so no crop is needed.
- Exit code 7 (confirmation needed) is no longer used.

## [0.1.0] - 2026-12-18

Initial release.

### Added
- `import` / `import-latest`: CSV → new Google spreadsheet with exact-size grid, `RAW` chunked upload, one-batch standard formatting, optional Drive folder, open in Chrome.
- `format` / `format-active`: standard formatting for one existing tab with crop-safety analysis (named/protected ranges, merges, charts, filters, conditional formats, cross-tab formulas).
- `auth login|status|logout` using OAuth 2.0 loopback + PKCE; separate `import` (`drive.file`) and `format` (`spreadsheets`) profiles; secrets stored in the macOS Keychain via `security -i` (no argv exposure).
- `config show|path|init|set` with strict validation and credential rejection; user config outside the repo.
- `drive create-folder` (app-owned destination folder compatible with `drive.file`).
- `doctor` (Node, config, Keychain round trip, OAuth, API reachability, browser, Downloads, launchers).
- `macos install|uninstall|status` and `scripts/install.sh`/`uninstall.sh`: launcher scripts with absolute paths, generated Finder Quick Action, stable Node path detection.
- Duplicate-execution guard (content hash + lock), partial-failure recovery (`[INCOMPLETE]` marker and instructions), retry/backoff that never retries non-idempotent creates on ambiguous failures.
- Sanitized structured logging; macOS notifications via `--notify`.
- 104 automated tests (unit + CLI integration against a fake Google backend).

### Security
- `RAW` input only; strict UTF-8; parse errors never echo cell contents; secrets masked in logs; no shell for subprocesses; URL allow-listing for `open`.

### Verification
- Automated: Linux, Node 22, fake Google/OAuth endpoints. `npm audit --omit=dev`: 0 vulnerabilities.
- **Not yet verified** (needs a Mac and a Google test project): live Sheets/Drive/OAuth calls, `security -i` write path, Automator workflow load, Shortcuts, Chrome AppleScript. Smoke-test checklist: `doctor` → `auth login` → `import` a synthetic CSV (leading zeros, `=1+1`, embedded newline) → right-click Quick Action.
