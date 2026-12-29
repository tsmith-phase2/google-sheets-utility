# macOS setup

Tested platform target: macOS 13 (Ventura) or later, Node.js ≥ 22.12 (LTS), Google Chrome.

> **Verification status.** The engine, CLI and generators are covered by automated tests on Linux with a fake Google backend. The pieces that only exist on macOS (Keychain via `security -i`, `osascript`, Automator workflow loading) are generated to documented formats but must be confirmed on a Mac. `sheet-tools doctor` is the checklist; manual fallbacks are given below.

## 1. Install

```bash
git clone <repo-url> ~/src/sheet-tools    # or copy the folder
cd ~/src/sheet-tools
scripts/install.sh
```

The installer: checks Node, runs `npm ci --omit=dev`, links `~/.local/bin/sheet-tools`, writes one launcher script to `~/.local/share/sheet-tools/bin/`, and creates the Finder Quick Action in `~/Library/Services/`.

Launchers embed **absolute paths** to `node` and the CLI. Quick Actions do not inherit your shell `PATH`, and neither do the launchers need it. If you upgrade or move Node (or move the repo), re-run `scripts/install.sh`; `sheet-tools doctor` warns when a launcher points at a node that no longer exists.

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

## 3. Keyboard shortcut (optional)

Quick Actions can be bound to a key: **System Settings → Keyboard → Keyboard Shortcuts → Services → Files and Folders → CSV to Google Sheets → Add Shortcut** (for example `⌃⌥⌘S`). Select a CSV in Finder, then press the keys. The `⌃⌥⌘` modifier set is almost always free; avoid combinations Chrome and Sheets use.

Replace `YOU` in the manual fallback above with your user name; `sheet-tools macos install` prints the exact launcher path.

## 4. Permissions macOS will ask for

| Prompt | Why | Where to change |
|---|---|---|
| Keychain access | Storing OAuth tokens | Click *Always Allow* for `security` on first use |
| Notifications from "Script Editor" | Success/failure banners (`osascript` notifications are attributed to Script Editor) | System Settings → Notifications → Script Editor |

The first run may show these prompts; approve once. `sheet-tools doctor` reports what is missing.

## 5. Notifications

The launchers pass `--notify`, so every run ends with a macOS notification (success, or the first line of the error). The full message is printed to stdout/stderr and the sanitized log at `~/.local/state/sheet-tools/sheet-tools.log`.

## 6. Uninstall

```bash
scripts/uninstall.sh           # keeps credentials and config
scripts/uninstall.sh --purge   # also revokes tokens, deletes Keychain items, config and logs
```
