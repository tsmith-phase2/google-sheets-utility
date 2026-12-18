#!/bin/bash
# Remove sheet-tools launchers, Quick Action and CLI symlink.
# Credentials and configuration are kept unless --purge is given.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LINK="${HOME}/.local/bin/sheet-tools"
PURGE=0

case "${1:-}" in
  --purge)   PURGE=1 ;;
  -h|--help) echo "Usage: scripts/uninstall.sh [--purge]   (--purge also signs out, deletes Keychain items, config and state)"; exit 0 ;;
  "")        ;;
  *)         echo "Unknown option: $1" >&2; exit 2 ;;
esac

cd "$REPO_DIR"

if [ "$PURGE" -eq 1 ] && command -v node >/dev/null 2>&1; then
  echo "==> Revoking tokens and deleting Keychain items"
  node bin/sheet-tools.js auth logout --client || true
fi

if command -v node >/dev/null 2>&1; then
  echo "==> Removing launchers and Quick Action"
  node bin/sheet-tools.js macos uninstall || true
fi

if [ -L "$LINK" ] && [ "$(readlink "$LINK")" = "$REPO_DIR/bin/sheet-tools.js" ]; then
  rm "$LINK"
  echo "==> Removed $LINK"
fi

if [ "$PURGE" -eq 1 ]; then
  CONFIG_DIR="${SHEET_TOOLS_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/sheet-tools}"
  STATE_DIR="${SHEET_TOOLS_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/sheet-tools}"
  for dir in "$CONFIG_DIR" "$STATE_DIR"; do
    if [ -d "$dir" ]; then rm -r "$dir"; echo "==> Deleted $dir"; fi
  done
else
  echo "Kept credentials, configuration and logs. Re-run with --purge to delete them."
fi

echo "Delete the three Shortcuts manually in the Shortcuts app (they cannot be removed by script)."
echo "Revoke access at https://myaccount.google.com/permissions if you did not use --purge."
