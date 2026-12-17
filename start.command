#!/bin/bash
# macOS: double-click this file to start StudentFund.
cd "$(dirname "$0")" || exit 1

# Finder does not load the shell profile, so look for Node.js in the usual places.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Install Node.js 24 LTS from https://nodejs.org and run this file again."
  read -n 1 -s -r -p "Press any key to close this window..."
  exit 1
fi

node scripts/start.mjs
echo
read -n 1 -s -r -p "Stopped. Press any key to close this window..."
