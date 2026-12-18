# Troubleshooting

Start with:

```bash
sheet-tools doctor
```

The sanitized log is at `~/.local/state/sheet-tools/sheet-tools.log` (never contains cell values or tokens). Add `--verbose` to mirror it to the terminal.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | Unexpected error |
| 2 | Usage error (bad command or flag) |
| 3 | Invalid configuration |
| 4 | Not signed in / authorization expired |
| 5 | Invalid input (bad CSV, bad URL, missing file) |
| 6 | Google API error (including partial import) |
| 7 | Formatted, but cropping needs confirmation |
| 8 | Environment problem (Keychain, macOS permission, missing tool) |

## Authentication

| Symptom | Fix |
|---|---|
| `No OAuth client is configured` | `sheet-tools auth login --client-file <client_secret.json>` |
| `Your Google authorization has expired or was revoked` | `sheet-tools auth login --profile <name>`. If it recurs every 7 days the consent screen is *External/Testing*: switch to *Internal* (see GOOGLE_SETUP). |
| `Google did not return a refresh token` | Remove the app at <https://myaccount.google.com/permissions> and log in again. |
| Browser shows `access_denied` / "app blocked" | Workspace admin must trust the client ID (GOOGLE_SETUP §4). |
| `The requested permission was not granted` | You unticked a permission on the consent screen. Log in again and approve all. |
| Keychain write/read fails | Unlock the login keychain; click *Always Allow* for `security`. On a locked-down Mac, check *Keychain Access* for a `com.phase2.sheet-tools` item. |

## Import

| Symptom | Fix |
|---|---|
| `not valid UTF-8` / `UTF-16` | Re-export the CSV as UTF-8 (Excel: "CSV UTF-8"). |
| `Malformed CSV … near line N` | A quote is unbalanced near that line. The message never includes cell text. |
| `exceeds the … cell limit` | Google Sheets caps a spreadsheet at 10,000,000 cells, 18,278 columns, 50,000 characters per cell. Split the file. |
| `Already imported moments ago` | The duplicate guard matched the same bytes within `import.duplicateWindowMinutes`. Use `--force` or set it to `0`. |
| `already being imported by another sheet-tools process` | A concurrent run holds the lock; wait, or delete a stale `import-*.lock` in the state directory. |
| `Import failed while writing data/formatting` | The spreadsheet was created but is incomplete and renamed `[INCOMPLETE] …`. Trash it from the printed link, then re-run (use `--force`). |
| Numbers show as text | By design (`RAW`, strings preserved). Set `import.inferDataTypes` to `true` to convert plain decimals; identifiers and leading-zero values stay text. |
| `Rate limit still exceeded` | Wait a minute and re-run. Large files issue many write requests. |
| Destination folder not accessible | `drive.file` only sees folders this tool created: `sheet-tools drive create-folder "CSV Imports" --set`. |

## Format

| Symptom | Fix |
|---|---|
| `Google could not find that file, or this authorization cannot access it` | The sheet was not created by this tool. Run `sheet-tools auth login --profile format`. |
| Exit 7 / `Cropping skipped` | Dependencies were found in the unused area (the message lists the category). Review them, or run `sheet-tools format <url> --yes` in a terminal. Everything else was still applied. |
| `no tab with gid=…` | The URL's `gid` does not exist. Select the tab and copy the address again. |
| `format-active` says macOS blocked access | System Settings → Privacy & Security → Automation → allow the calling app to control Google Chrome. |
| `format-active` cannot find a URL | Chrome must be running with a window; set `macos.browser` for Brave/Edge. |

## macOS integration

| Symptom | Fix |
|---|---|
| Shortcut does nothing / "command not found" | Use the absolute launcher path from `sheet-tools macos install`. Re-run `scripts/install.sh` after upgrading Node. |
| `Run Shell Script` blocked | Shortcuts → Settings → Advanced → *Allow Running Scripts*. |
| `import-latest` finds nothing | The download must be a finished `.csv` in `macos.downloadsDirectory`; `.crdownload`/`.part` files are ignored. Grant Files and Folders access to Downloads. |
| No notification banners | Allow notifications for *Script Editor* in System Settings. |
| Quick Action missing in Finder | `/System/Library/CoreServices/pbs -update`, then log out/in; or build it manually (MACOS_SETUP §2). |

## Reset

```bash
sheet-tools auth logout --client   # revoke tokens and delete the OAuth client from the Keychain
scripts/uninstall.sh --purge       # remove everything
```
