# CLAUDE.md: sheet-tools

macOS utility: CSV → formatted Google Sheet; format an existing tab. Node.js ESM CLI is the engine; Shortcuts/Quick Actions only launch it.

## Commands

```bash
npm ci
npm test            # node:test, tests/*.test.js; no network, no Google account
npm run lint        # eslint (+ @stylistic); must be clean
npm run check       # lint + test
npm run audit:prod
node bin/sheet-tools.js --help
```

## Architecture (keep these boundaries)

| Path | Responsibility |
|---|---|
| `src/cli/` | Arg parsing (`node:util.parseArgs`), command modules, `context.js` DI container, `import-runner.js`. No business logic. |
| `src/services/` | Orchestration: `importer.js` (two-pass import), `formatter.js` (existing tab), `ledger.js` (duplicate guard + lock). Independent of macOS. |
| `src/csv/` | `reader.js` (UTF-8 decode, streaming parse, scan pass, chunk pass), `coerce.js`, `limits.js`. |
| `src/google/` | `http.js` (auth, retry), `sheets.js`, `drive.js`, `format.js` (pure request builder), `crop-safety.js` (pure analysis), `a1.js`. |
| `src/auth/` | `oauth.js` (PKCE loopback, token refresh), `secret-store.js` (Keychain / in-memory), `profiles.js` (scopes). |
| `src/config/` | Defaults, strict schema validation, load/save of the user config. |
| `src/macos/` | `downloads`, `chrome` (AppleScript), `open`, `notify`, `installer`. The only place that touches macOS. |
| `src/utils/` | Errors/exit codes, logger + redaction, paths, process runner, URL parsing, safe fs. |

## Rules

- **Security first.** Never log or print cell values, file contents, tokens or secrets. Route anything logged through `utils/redact.js`. Parse errors must not echo content.
- Imports use `RAW` only. Do not add `USER_ENTERED`. Config rejects it.
- Secrets only in the Keychain (`security -i` over stdin). Never in argv, config, env, logs or the repo. Config keys that look like credentials are rejected.
- Subprocesses: `utils/process.js` `run()` (no shell, argv arrays). Pass user-controlled text as AppleScript **arguments**, never interpolate.
- Google endpoints are constants; base URLs are overridable only via constructor (tests), never env/config.
- Retry rule: creates (non-idempotent) are retried only on 429. Everything else idempotent may retry 5xx/network.
- Existing-sheet operations must never write cell values or touch other tabs; cropping requires the crop-safety check or explicit confirmation.
- Formatting order is a contract: freeze → font family → font size → crop → auto-resize → banding (`google/format.js`).
- Shared behavior has one implementation (e.g., URL parsing in `utils/sheet-url.js`, formatting in `google/format.js`). Search before adding.
- Tests use **synthetic data only**, in tmp dirs. Real employee/company data must never appear in fixtures.
- Style: ES modules, `const` (never `var`), JSDoc on functions/classes/data shapes, minimal inline comments, align related assignments where practical, no extra runtime dependencies without a security review (currently only `csv-parse`).
- Keep README, CHANGELOG and this file current with any behavior change.

## Testing notes

- `tests/helpers/mock-google.js` fakes Sheets/Drive with fault injection (`mock.fail('PUT', 429, {count})`); `tests/helpers/harness.js` wires `main()` with an in-memory secret store and a fetch router for the OAuth token endpoint. Use `h.run([...])` for end-to-end command tests.
- Keychain, `osascript`, `open` are tested with injected `runner`s; real macOS behavior needs manual verification (see CHANGELOG → Verification).

## Exit codes

0 ok · 1 general · 2 usage · 3 config · 4 auth · 5 input · 6 API (incl. partial import) · 7 confirmation needed · 8 environment.
