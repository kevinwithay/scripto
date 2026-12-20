#!/usr/bin/env bash
# Build a simple drag-to-Applications DMG without needing Finder automation.
# Usage: scripts/make-dmg.sh [path/to/Scripto.app] [version]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="${1:-$ROOT/src-tauri/target/release/bundle/macos/Scripto.app}"
VERSION="${2:-0.1.0}"
ARCH="$(uname -m)"
OUT_DIR="$ROOT/release"
OUT="$OUT_DIR/Scripto_${VERSION}_${ARCH}.dmg"

if [[ ! -d "$APP" ]]; then
  echo "Cannot find $APP — run 'npm run app:build:app' first." >&2
  exit 1
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$OUT_DIR"
rm -rf "$OUT_DIR/Scripto.app"
cp -R "$APP" "$OUT_DIR/Scripto.app"
cp -R "$APP" "$STAGE/Scripto.app"
ln -s /Applications "$STAGE/Applications"

rm -f "$OUT"
hdiutil create -quiet -volname "Scripto" -srcfolder "$STAGE" -ov -format UDZO "$OUT"
echo "Built $OUT"
echo "Copied $OUT_DIR/Scripto.app"
