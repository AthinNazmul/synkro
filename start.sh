#!/bin/sh
# Starts Synkro on Linux and macOS. Press Ctrl+C to stop it.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Synkro needs Node.js 20 or newer. Get it from https://nodejs.org and run this again."
  exit 1
fi
if [ ! -d node_modules/ws ]; then
  echo "Installing Synkro (first run only)..."
  npm install --no-fund --no-audit || exit 1
fi
exec node bin/synkro.js "$@"
