# Google Cloud and Workspace setup

One-time setup. Nothing here requires a hosted service: the tool talks directly from your Mac to Google's APIs.

## 1. Cloud project

1. In the [Google Cloud Console](https://console.cloud.google.com/), create (or reuse) a project owned by your organization, e.g. `phase2-sheet-tools`.
2. **APIs & Services → Library**: enable
   - **Google Sheets API**
   - **Google Drive API**
3. **Do not** create a service account or enable domain-wide delegation. This tool deliberately acts only as the signed-in user.

## 2. OAuth consent screen

- **User type: Internal** (recommended for Phase2). Internal apps need no Google verification and refresh tokens do **not** expire after 7 days.
- If you must use **External**, be aware: in *Testing* status refresh tokens expire after 7 days (symptom: `Your Google authorization has expired or was revoked` weekly), and sensitive scopes require verification to go to *Production*.
- Add the scopes below on the consent screen (Data Access):

| Profile | Scope | Sensitivity | Used for |
|---|---|---|---|
| `import` | `https://www.googleapis.com/auth/drive.file` | Non-sensitive | Creating spreadsheets, writing and formatting them, moving them to a folder this tool created |
| `format` | `https://www.googleapis.com/auth/spreadsheets` | Sensitive | Formatting **existing** spreadsheets created elsewhere |

### Why two profiles

`drive.file` only grants access to files this OAuth client created (or that you explicitly open with it). It is the minimum needed for the core workflow (CSV → new spreadsheet), so import never holds broad access.

Formatting an arbitrary existing spreadsheet needs more. The narrowest scope that allows it is `spreadsheets`; `drive.file` alone cannot see files made by other apps. Rather than request it up front, authorize it only if you use `format` / `format-active` on sheets this tool did not create:

```bash
sheet-tools auth login --profile import   # everyday use
sheet-tools auth login --profile format   # only when formatting existing sheets
```

`format` tries the `import` authorization first and only falls back to `format` when Google reports the file is not accessible. Sheets created by `import` can therefore be re-formatted without the broader scope.

> **Destination folder.** `drive.file` cannot see folders it did not create, and requesting full `drive` access just to file spreadsheets is not worth it. Use `sheet-tools drive create-folder "CSV Imports" --set` to create a folder the tool owns and set it as `drive.destinationFolderId`.

## 3. OAuth client

1. **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Desktop app**. Name it `sheet-tools`.
3. **Download JSON** (`client_secret_….json`).
4. Store it in the Keychain and sign in (the file is only read once; delete it afterwards):

```bash
sheet-tools auth login --client-file ~/Downloads/client_secret_XXXX.json
rm ~/Downloads/client_secret_XXXX.json
```

For a Desktop-app client the "secret" is not confidential in the way a server secret is (Google documents this), but it is still stored in the Keychain, never in config or the repository.

Each team member can reuse the same OAuth client JSON (distribute it via your password manager, not email or chat) and signs in with their own Google account; tokens are per user and per Mac.

## 4. Workspace administrator configuration

Needed only if your Workspace restricts third-party apps (recommended for Phase2):

1. **Admin console → Security → Access and data control → API controls → Manage Third-Party App Access**.
2. **Configure new app → OAuth App Name Or Client ID** → paste the client ID (`…apps.googleusercontent.com`) → select it.
3. Choose **Trusted** (or *Limited* with the scopes above allowed) for the relevant organizational unit.
4. If *Internal* consent is used, the client belongs to your org automatically; the trust setting above still governs scope access.

Optional hardening:

- Restrict the client to the OUs that need it.
- Review **Reporting → Audit and investigation → OAuth log events** for token grants by this client.
- Use Context-Aware Access if you require managed devices.

## 5. Verify

```bash
sheet-tools auth status --verify
sheet-tools doctor
```

## What is not covered by this document

- Shared drives: moving spreadsheets into a shared-drive folder requires membership and a folder created by this tool; see `docs/TROUBLESHOOTING.md`.
- Quotas: the default Sheets API quota (60 write requests/min/user) is ample for typical files; very large imports spread over several minutes. The client backs off and retries automatically.
