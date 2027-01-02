#!/usr/bin/env bash
#
# Build the Fortune Cookie mini program.
#
#   scripts/build.sh                 build the release package into dist/
#   scripts/build.sh --target watch  pass extra flags through to zeus
#
# Always builds with --png2vg false. By default zeus converts every PNG in the
# app, the icon included, into a palettised TGA; the watch's app list and the
# simulator cannot decode that, so the app installs without an icon and the
# device log repeats "Resource load failed: .../assets/icon.png". A plain
# `zeus build` or `zeus dev` produces that iconless package, so use this script
# instead.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

if [[ -x node_modules/.bin/zeus ]]; then
  ZEUS=node_modules/.bin/zeus
elif command -v zeus >/dev/null 2>&1; then
  ZEUS=zeus
else
  echo "error: zeus is not installed - run 'npm install -g @zeppos/zeus-cli' or install the project dependencies" >&2
  exit 1
fi

# Fail when app code uses a Zepp OS API without importing it from @zos/*.
node "$ROOT/scripts/check-imports.mjs"

# Build the byte ranges for the mood menu from the current quotes.json.
node "$ROOT/scripts/build-quote-index.mjs"

"$ZEUS" build --png2vg false "$@"

# Fail the build if the packaged icon is not a PNG, so a zeus update or a
# renamed flag cannot silently ship the iconless package again.
node "$ROOT/scripts/check-icon.mjs"

# Fail the build if a saying in quotes.json can never be shown, because it is
# outside the loader's window or the file no longer parses.
node "$ROOT/scripts/check-quotes.mjs"
