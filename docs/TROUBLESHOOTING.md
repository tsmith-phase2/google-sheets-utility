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
| 8 | Environment problem (Keychain, macOS permission, missing tool) |

## Authentication

| Symptom | Fix |
|---|---|
| `No OAuth client is configured` | `sheet-tools auth login --client-file <client_secret.json>` |
| `Your Google authorization has expired or was revoked` | `sheet-tools auth login`. If it recurs every 7 days the consent screen is *External/Testing*: switch to *Internal* (see GOOGLE_SETUP). |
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

## macOS integration

| Symptom | Fix |
|---|---|
| Quick Action does nothing / "command not found" | Use the absolute launcher path from `sheet-tools macos install`. Re-run `scripts/install.sh` after upgrading Node. |
| No notification banners | Allow notifications for *Script Editor* in System Settings. |
| Quick Action missing in Finder | `/System/Library/CoreServices/pbs -update`, then log out/in; or build it manually (MACOS_SETUP §2). |

## Reset

```bash
sheet-tools auth logout --client   # revoke tokens and delete the OAuth client from the Keychain
scripts/uninstall.sh --purge       # remove everything
```
