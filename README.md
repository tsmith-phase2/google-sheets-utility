# sheet-tools

Import CSV files into Google Sheets and apply standardized formatting from macOS with one keystroke. Built for reviewing user exports, application inventories, access reviews and audit evidence.

- **Node.js CLI** is the engine; **Shortcuts** and **Finder Quick Actions** are thin launchers.
- **No** spreadsheet-bound scripts, macros, add-ons, Chrome extensions, hosted services or service accounts.
- CSV is parsed **locally**, uploaded directly to Google APIs with `RAW` input (no formula injection), credentials live in the **macOS Keychain**.

## Quick start

```bash
scripts/install.sh                                                  # macOS, Node >= 22.12
sheet-tools auth login --client-file ~/Downloads/client_secret_*.json   # see docs/GOOGLE_SETUP.md
sheet-tools doctor
sheet-tools import ~/Downloads/users.csv
```

Then create the three Shortcuts per [docs/MACOS_SETUP.md](docs/MACOS_SETUP.md).

## Commands

```bash
sheet-tools auth login [--profile import|format|all] [--client-file FILE]
sheet-tools auth status [--verify]
sheet-tools auth logout [--profile P] [--client]

sheet-tools import [--force] [--no-open] [--] FILE.csv [FILE.csv ...]
sheet-tools import-latest [--force] [--no-open]

sheet-tools format [--crop auto|skip|force] [--yes] "https://docs.google.com/spreadsheets/d/ID/edit#gid=0"
sheet-tools format-active [--crop ...] [--yes]

sheet-tools config show | path | init [--force] | set <key> <value>
sheet-tools drive create-folder [--set] "<name>"
sheet-tools macos install | uninstall | status
sheet-tools doctor [--offline]
```

Global flags: `--notify` (macOS notification), `--verbose` (mirror sanitized log), `--help`. Exit codes are documented in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## What `import` does

1. Validates the file (`.csv`, UTF-8/BOM, not binary) and **scans it fully** against Google Sheets limits (10M cells, 18,278 columns, 50,000 chars/cell) before touching Google.
2. Creates a spreadsheet named after the file (without `.csv`) with the **exact** grid size: no blank rows/columns to delete later.
3. Streams the data in ~1.5 MB chunks (`RAW`; leading zeros, long IDs, emails and `=…` text preserved verbatim), retrying 429/5xx safely.
4. Applies the standard formatting in **one** `batchUpdate`, optionally moves the file into your folder, and opens it in Chrome.
5. Guards against double-runs (same file bytes within 10 minutes reuse the existing sheet) and marks failed imports `[INCOMPLETE]` with a recovery message instead of retrying into duplicates.

## Standard formatting (in order)

1. Freeze row 1 · 2. Roboto Mono · 3. Size 10 · 4. Crop to data · 5. Auto-resize populated columns · 6. Alternating colors with a distinct header.

`format` applies the same to one existing tab without changing values or other tabs. Cropping an existing tab only happens when no dependency (formulas, named/protected ranges, charts, filters, merges, conditional formats) reaches the removed area; otherwise it is skipped (exit 7) unless you confirm or pass `--yes`.

## Configuration

User settings live **outside the repo** in `~/.config/sheet-tools/config.json` (`sheet-tools config path`). Only the keys you change need to be present; the file is validated and may never contain credentials.

```json
{
  "spreadsheet": {
    "fontFamily": "Roboto Mono", "fontSize": 10, "frozenRows": 1,
    "cropToData": true, "autoResizeColumns": true,
    "alternatingColors": { "enabled": true, "headerColor": "#E0E0E0", "firstBandColor": "#FFFFFF", "secondBandColor": "#F5F5F5" }
  },
  "import": {
    "valueInputOption": "RAW", "preserveLeadingZeros": true, "preserveIdentifiers": true,
    "inferDataTypes": false, "duplicateWindowMinutes": 10
  },
  "drive": { "destinationFolderId": null },
  "macos": { "downloadsDirectory": "~/Downloads", "browser": "Google Chrome", "openAfterImport": true }
}
```

`valueInputOption` accepts only `RAW` by design. Optional environment variables (paths and log level only) are listed in `.env.example`.

## Documentation

- [Google Cloud / Workspace setup](docs/GOOGLE_SETUP.md)
- [macOS setup, Shortcuts, keyboard shortcuts](docs/MACOS_SETUP.md)
- [Security model](docs/SECURITY.md)
- [Troubleshooting and exit codes](docs/TROUBLESHOOTING.md)
- [Changelog](CHANGELOG.md) · [Contributor/agent notes](CLAUDE.md)

## Development

```bash
npm ci
npm run check      # eslint + node:test (no network or Google account needed)
```

Tests run the real CLI against an in-process fake of the Sheets/Drive/OAuth endpoints (`tests/helpers/`). All fixtures are synthetic; never use real employee or company data in tests.

## Known limitations

- macOS-specific pieces (Keychain, AppleScript, Quick Action, Shortcuts) are generated to documented formats and covered by unit tests, but have not been exercised on a Mac or against the live Google APIs in CI. Run `sheet-tools doctor`, then a smoke test with a synthetic CSV (see CHANGELOG *Verification*).
- Quick Action bundles are generated rather than exported from Automator; a manual fallback is documented.
- Shortcut files (`.shortcut`) are signed by macOS and cannot be generated, so they are created by following the steps in the docs.
- Single-tab import only; delimiter is comma; one new spreadsheet per CSV.
- Data validation rules on existing tabs are not inspected by the crop-safety check.
- Formatting existing sheets owned by other apps needs the broader `spreadsheets` authorization.

## Future enhancements

Downloads-folder watcher (deliberately excluded from v0.1) · TSV/semicolon delimiters with auto-detect · multi-tab import · per-column type hints/profile files · Shared Drive destinations · bold header option · signed/notarized menu-bar wrapper · `--json` output for automation.
