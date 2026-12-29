#!/bin/bash
# Install sheet-tools on this Mac: dependencies, CLI symlink, launcher, Finder Quick Action.
# Safe to re-run (idempotent). Requires macOS and Node.js >= 22.12 already installed.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LINK_DIR="${HOME}/.local/bin"
WITH_SYMLINK=1
EXTRA_ARGS=()

usage() {
  cat <<USAGE
Usage: scripts/install.sh [--no-symlink] [--no-quick-action] [--node /path/to/node]

  --no-symlink        Do not create ${LINK_DIR}/sheet-tools
  --no-quick-action   Only create launcher scripts (skip the Finder Quick Action)
  --node PATH         Embed this node binary in the launchers (default: auto-detected)
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --no-symlink)      WITH_SYMLINK=0 ;;
    --no-quick-action) EXTRA_ARGS+=("--no-quick-action") ;;
    --node)            shift; EXTRA_ARGS+=("--node" "${1:?--node needs a path}") ;;
    -h|--help)         usage; exit 0 ;;
    *)                 echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

if [ "$(uname -s)" != "Darwin" ]; then
  echo "sheet-tools installs on macOS only (found $(uname -s))." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required. Install a current LTS release (e.g. 'brew install node') and re-run." >&2
  exit 1
fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=12)?0:1)'; then
  echo "Node.js >= 22.12 is required (found $(node -v))." >&2
  exit 1
fi

cd "$REPO_DIR"
echo "==> Installing dependencies (production only)"
npm ci --omit=dev --no-audit --no-fund

echo "==> Creating launchers and Finder Quick Action"
node bin/sheet-tools.js macos install ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}

if [ "$WITH_SYMLINK" -eq 1 ]; then
  mkdir -p "$LINK_DIR"
  ln -sf "$REPO_DIR/bin/sheet-tools.js" "$LINK_DIR/sheet-tools"
  echo "==> Linked $LINK_DIR/sheet-tools"
  case ":$PATH:" in *":$LINK_DIR:"*) ;; *) echo "    Note: add $LINK_DIR to your PATH to run 'sheet-tools' from a terminal." ;; esac
fi

echo "==> Offline health check"
node bin/sheet-tools.js doctor --offline || true

cat <<NEXT

Next steps
  1. Create the Google OAuth client:   docs/GOOGLE_SETUP.md
  2. Sign in:                          node "$REPO_DIR/bin/sheet-tools.js" auth login --client-file ~/Downloads/client_secret_XXXX.json
  3. Optional keyboard shortcut:       docs/MACOS_SETUP.md (section 3)
  4. Verify everything:                node "$REPO_DIR/bin/sheet-tools.js" doctor
NEXT
