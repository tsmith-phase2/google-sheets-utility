# Security

CSV exports can contain employee, customer and security data. Security is the first design priority.

## Data flow

```
CSV on disk ──(read-only, local parse)──▶ sheet-tools (your Mac) ──HTTPS──▶ sheets.googleapis.com / www.googleapis.com
                                              │
                                              └── macOS Keychain (OAuth client + refresh tokens)
```

- No intermediary server, proxy, telemetry or analytics. The only network destinations are `accounts.google.com` (login), `oauth2.googleapis.com` (tokens), `sheets.googleapis.com` and `www.googleapis.com` (Drive).
- The original CSV is opened read-only and is never modified, moved or deleted.
- Parsing and validation happen locally and complete before any spreadsheet is created.

## Controls

| Area | Control |
|---|---|
| Authentication | OAuth 2.0 installed-app flow: loopback redirect on `127.0.0.1` (random port), PKCE (S256), `state` verified in constant time, one-shot listener with 5-minute timeout. Only fixed Google endpoints are used; endpoint URLs in a downloaded client JSON are ignored. |
| Least privilege | A single scope, `drive.file` (files this tool created). No `spreadsheets`, no `drive`, no Gmail, no admin scopes. No service accounts, no domain-wide delegation. |
| Secret storage | Client credentials and refresh tokens live only in the macOS Keychain. Writes use `security -i` with the command on **stdin**, so secrets never appear in `ps`/argv. Access tokens are memory-only. `config.json` rejects any key that looks like a credential. |
| Formula injection | Values are sent with `valueInputOption=RAW` (the only accepted setting); a cell like `=HYPERLINK(...)` is stored as text and is never evaluated. Type inference is off by default; when on, only plain decimal numbers are converted, never leading-zero or >15-digit identifiers. |
| Logging | Structured JSON lines to a `0600` file. Every field is sanitized: values of keys such as `token`, `secret`, `authorization`, `rows`, `values`, `cell` are masked and token-shaped strings are scrubbed. Cell values are never logged and CSV parse errors report line numbers only. Google error messages are scrubbed and truncated. |
| Sharing | The tool never changes sharing/permissions. New spreadsheets are private to the creator (Drive default). |
| Process execution | All subprocesses (`security`, `osascript`, `open`) are spawned without a shell with argument arrays. File names, browser names, notification text and URLs are passed as arguments to fixed AppleScripts, never interpolated. `open` only accepts `https` URLs on Google hosts. |
| Destructive actions | Never deletes or trashes anything and never touches existing spreadsheets. Incomplete imports are renamed `[INCOMPLETE] …` and reported; they are never silently deleted or retried into duplicates. |
| Supply chain | One runtime dependency (`csv-parse`, mature, zero transitive dependencies). Everything else (OAuth, REST, CLI parsing) uses Node built-ins. `npm audit` is clean; CI should run `npm run audit:prod`. |
| Files on disk | Config/state directories `0700`, files `0600`. State holds only a SHA-256 of imported files with the spreadsheet link and timestamp (24 h) used to block accidental duplicates; no names or contents. |

## Residual risks and recommendations

1. **Local compromise.** Anyone who can run code as you can use the Keychain-stored refresh token (macOS may prompt). Use FileVault and a managed device.
2. **Imported data lands in Google Drive** under the user's account and Workspace retention/DLP policies. Move sensitive exports into a restricted folder yourself.
3. **Narrow scope by design.** `drive.file` cannot read or modify any spreadsheet the tool did not create.
4. **Shared OAuth client.** The Desktop client secret is not a true secret, but treat the JSON as internal. Restrict who may authorize it via Workspace *API controls*.
5. **Logs include file names** (base name only) and spreadsheet IDs. They contain no contents.
6. **Change control.** Adding the OAuth client in the Admin console, and the third-party data flow to Google APIs are material access changes; record them in the usual SOC 2 change process.

## Reporting

Report suspected vulnerabilities to Business Technology; do not open a public issue with sample data.
