#!/bin/bash
# Install the exact Obsidian HUD companion files into one explicitly named Vault.
# Existing companion files are copied to a timestamped project backup first.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE="$ROOT/obsidian-companion"
VAULT="${1:-}"

if [ -z "$VAULT" ]; then
  echo "usage: $0 /absolute/path/to/Vault" >&2
  exit 2
fi
if [ ! -d "$VAULT/.obsidian" ]; then
  echo "install companion: target is not an Obsidian Vault: $VAULT" >&2
  exit 2
fi
if [ ! -f "$SOURCE/manifest.json" ] || [ ! -f "$SOURCE/main.js" ] || [ ! -f "$SOURCE/styles.css" ]; then
  echo "install companion: source bundle is incomplete: $SOURCE" >&2
  exit 2
fi

TARGET="$VAULT/.obsidian/plugins/dsh-obsidian-hud"
BACKUP="$ROOT/backups/obsidian-companion/$(date +%Y%m%d-%H%M%S)"
if [ -d "$TARGET" ]; then
  mkdir -p "$BACKUP"
  cp -R "$TARGET" "$BACKUP/dsh-obsidian-hud"
  echo "install companion: previous copy backed up to $BACKUP/dsh-obsidian-hud"
fi

mkdir -p "$TARGET"
cp "$SOURCE/manifest.json" "$TARGET/manifest.json"
cp "$SOURCE/main.js" "$TARGET/main.js"
cp "$SOURCE/styles.css" "$TARGET/styles.css"

SOURCE_SUMS="$(cd "$SOURCE" && shasum -a 256 manifest.json main.js styles.css)"
TARGET_SUMS="$(cd "$TARGET" && shasum -a 256 manifest.json main.js styles.css)"
if [ "$SOURCE_SUMS" != "$TARGET_SUMS" ]; then
  echo "install companion: checksum verification failed" >&2
  exit 1
fi

echo "install companion: verified $TARGET"
echo "Next: enable 'DeepSeek Harness AI HUD' in Obsidian Settings -> Community plugins."
