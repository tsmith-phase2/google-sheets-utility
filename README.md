# sheet-tools

Right-click a CSV in Finder and get a formatted Google Sheet. Built for reviewing user exports, application inventories, access reviews and audit evidence.

- **Node.js CLI** is the engine; a **Finder Quick Action** (assignable to a keyboard shortcut) is a thin launcher.
- **No** spreadsheet-bound scripts, macros, add-ons, browser extensions, hosted services or service accounts.
- CSV is parsed **locally**, uploaded directly to Google APIs with `RAW` input (no formula injection), credentials live in the **macOS Keychain**.

## Quick start

```bash
scripts/install.sh                                                  # macOS, Node >= 22.12
sheet-tools auth login --client-file ~/Downloads/client_secret_*.json   # see docs/GOOGLE_SETUP.md
sheet-tools doctor
sheet-tools import ~/Downloads/users.csv
```

Then right-click any `.csv` in Finder → Quick Actions → **CSV to Google Sheets** (see [docs/MACOS_SETUP.md](docs/MACOS_SETUP.md)).

## Commands

```bash
sheet-tools auth login [--client-file FILE]
sheet-tools auth status [--verify]
sheet-tools auth logout [--client]

sheet-tools import [--force] [--no-open] [--] FILE.csv [FILE.csv ...]

sheet-tools config show | path
sheet-tools macos install | uninstall | status
sheet-tools doctor [--offline]
```

Global flags: `--notify` (macOS notification), `--verbose` (mirror sanitized log), `--help`. Exit codes are documented in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## What `import` does

1. Validates the file (`.csv`, UTF-8/BOM, not binary) and **scans it fully** against Google Sheets limits (10M cells, 18,278 columns, 50,000 chars/cell) before touching Google.
2. Creates a spreadsheet named after the file (without `.csv`) with the **exact** grid size: no blank rows/columns to delete later.
3. Streams the data in ~1.5 MB chunks (`RAW`; leading zeros, long IDs, emails and `=…` text preserved verbatim), retrying 429/5xx safely.
4. Applies the standard formatting in **one** `batchUpdate`, and opens it in your browser.
5. Guards against double-runs (same file bytes within 10 minutes reuse the existing sheet) and marks failed imports `[INCOMPLETE]` with a recovery message instead of retrying into duplicates.

## Standard formatting (in order)

1. Freeze row 1 · 2. Roboto Mono · 3. Size 10 · 4. Auto-resize populated columns · 5. Alternating colors with a distinct header.

(The grid is created at exactly the data size, so no separate crop step is needed.) Formatting an existing sheet is deliberately not supported; use a template or Sheets' own tools.

## Configuration

User settings live **outside the repo** in `~/.config/sheet-tools/config.json` (`sheet-tools config path`). Create the file yourself (see `config path`); only the keys you change need to be present; the file is validated and may never contain credentials.

```json
{
  "spreadsheet": {
    "fontFamily": "Roboto Mono", "fontSize": 10, "frozenRows": 1,
    "autoResizeColumns": true,
    "alternatingColors": { "enabled": true, "headerColor": "#E0E0E0", "firstBandColor": "#FFFFFF", "secondBandColor": "#F5F5F5" }
  },
  "import": {
    "valueInputOption": "RAW", "preserveLeadingZeros": true, "preserveIdentifiers": true,
    "inferDataTypes": false, "duplicateWindowMinutes": 10
  },
  "macos": { "browser": "Google Chrome", "openAfterImport": true }
}
```

`valueInputOption` accepts only `RAW` by design. Optional environment variables (paths and log level only) are listed in `.env.example`.

## Documentation

- [Google Cloud / Workspace setup](docs/GOOGLE_SETUP.md)
- [macOS setup and keyboard shortcut](docs/MACOS_SETUP.md)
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

- macOS-specific pieces (Keychain, Quick Action) are generated to documented formats and covered by unit tests, but have not been exercised on a Mac or against the live Google APIs in CI. Run `sheet-tools doctor`, then a smoke test with a synthetic CSV (see CHANGELOG *Verification*).
- Quick Action bundles are generated rather than exported from Automator; a manual fallback is documented.
- Single-tab import only; delimiter is comma; one new spreadsheet per CSV.
- Only new sheets are formatted; existing sheets, `import-latest` and Drive folders were removed in 0.2.0 to keep the tool small (see CHANGELOG).

## Future enhancements

Downloads-folder watcher · TSV/semicolon delimiters with auto-detect · multi-tab import · per-column type hints/profile files · Shared Drive destinations · bold header option · signed/notarized menu-bar wrapper · `--json` output for automation.
