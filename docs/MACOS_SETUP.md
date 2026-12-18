# macOS setup

Tested platform target: macOS 13 (Ventura) or later, Node.js ≥ 22.12 (LTS), Google Chrome.

> **Verification status.** The engine, CLI and generators are covered by automated tests on Linux with a fake Google backend. The pieces that only exist on macOS (Keychain via `security -i`, `osascript`, Automator workflow loading, Shortcuts) are generated to documented formats but must be confirmed on a Mac. `sheet-tools doctor` is the checklist; manual fallbacks are given below.

## 1. Install

```bash
git clone <repo-url> ~/src/sheet-tools    # or copy the folder
cd ~/src/sheet-tools
scripts/install.sh
```

The installer: checks Node, runs `npm ci --omit=dev`, links `~/.local/bin/sheet-tools`, writes three launcher scripts to `~/.local/share/sheet-tools/bin/`, and creates the Finder Quick Action in `~/Library/Services/`.

Launchers embed **absolute paths** to `node` and the CLI. Shortcuts and Quick Actions do not inherit your shell `PATH`, and neither do the launchers need it. If you upgrade or move Node (or move the repo), re-run `scripts/install.sh`; `sheet-tools doctor` warns when a launcher points at a node that no longer exists.

Then complete [Google setup](GOOGLE_SETUP.md) and run `sheet-tools auth login --client-file …`.

## 2. Finder Quick Action (generated)

`scripts/install.sh` creates **CSV to Google Sheets** under *Quick Actions* (Finder → right-click a `.csv` → Quick Actions). It passes the selected files to the launcher as arguments, so paths with spaces and special characters are safe.

If it does not appear:

```bash
/System/Library/CoreServices/pbs -update
```

then enable it in **System Settings → Keyboard → Keyboard Shortcuts → Services → Files and Folders**, and, if needed, log out and in.

Manual fallback (if the generated workflow is rejected on your macOS version): open **Automator → New → Quick Action**, set *Workflow receives current* **files or folders** in **Finder**, add **Run Shell Script** (shell `/bin/zsh`, *Pass input* **as arguments**) with:

```zsh
'/Users/YOU/.local/share/sheet-tools/bin/import-selected' "$@"
```

Save as *CSV to Google Sheets*.

## 3. The three Shortcuts

Create each in the **Shortcuts** app (File → New Shortcut). Labels vary slightly between macOS versions.

If **Run Shell Script** is refused, open Shortcuts → Settings → Advanced and enable **Allow Running Scripts**.

### CSV to Google Sheets (selected Finder files)

1. Add the action **Run Shell Script**.
2. Shell: `/bin/zsh`. Input: **Shortcut Input**. Pass Input: **as arguments**.
3. Script:
   ```zsh
   '/Users/YOU/.local/share/sheet-tools/bin/import-selected' "$@"
   ```
4. In the shortcut's details (ⓘ): enable **Use as Quick Action → Finder** and set *Receive* to **Files** (restrict to CSV if offered).

### Latest CSV to Google Sheets

1. Add **Run Shell Script** (shell `/bin/zsh`, no input).
2. Script:
   ```zsh
   '/Users/YOU/.local/share/sheet-tools/bin/import-latest'
   ```

### Format Google Sheet

1. Add **Run Shell Script** (shell `/bin/zsh`, no input).
2. Script:
   ```zsh
   '/Users/YOU/.local/share/sheet-tools/bin/format-active'
   ```

Replace `YOU` with your user name; `sheet-tools macos install` prints the exact paths.

## 4. Keyboard shortcuts, Spotlight, menu bar

| Action | Recommended shortcut |
|---|---|
| Latest CSV to Google Sheets | `⌃⌥⌘I` |
| Format Google Sheet | `⌃⌥⌘F` |
| CSV to Google Sheets (Finder selection) | `⌃⌥⌘S`, or right-click → Quick Actions |

Avoid combinations other apps use (Chrome and Sheets bind many `⌘`/`⇧⌘` keys; the `⌃⌥⌘` modifier set is almost always free).

- **Keyboard shortcut**: in the Shortcuts app, select the shortcut → details (ⓘ) → **Add Keyboard Shortcut**, then press the keys. Shortcuts run from any app.
- **Spotlight**: on macOS Sequoia (15) and later, shortcuts appear when you type their name in Spotlight (`⌘Space`, then "Latest CSV…"); on older versions use the keyboard shortcut or menu bar.
- **Menu bar**: details (ⓘ) → **Pin in Menu Bar**.

## 5. Permissions macOS will ask for

| Prompt | Why | Where to change |
|---|---|---|
| "Shortcuts/Terminal would like to access files in your Downloads folder" | `import-latest` reads `~/Downloads` | System Settings → Privacy & Security → Files and Folders |
| "… wants to control Google Chrome" | `format-active` reads the active tab URL via AppleScript | Privacy & Security → Automation |
| Keychain access | Storing OAuth tokens | Click *Always Allow* for `security` on first use |
| Notifications from "Script Editor" | Success/failure banners (`osascript` notifications are attributed to Script Editor) | System Settings → Notifications → Script Editor |

The first run of each shortcut may show these prompts; approve once. `sheet-tools doctor` reports what is missing.

## 6. Notifications

The launchers pass `--notify`, so every run ends with a macOS notification (success, or the first line of the error). The full message is printed to stdout/stderr and the sanitized log at `~/.local/state/sheet-tools/sheet-tools.log`.

## 7. Uninstall

```bash
scripts/uninstall.sh           # keeps credentials and config
scripts/uninstall.sh --purge   # also revokes tokens, deletes Keychain items, config and logs
```

Delete the three Shortcuts in the Shortcuts app manually.

## 8. Not included (by design)

Automatic Downloads-folder monitoring is intentionally not part of the initial release; see *Future enhancements* in the README.
