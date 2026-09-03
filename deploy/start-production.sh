#!/usr/bin/env bash
set -euo pipefail

ROOT="/home/q/Documents/Projects/conviction-engine-v4"
cd "${ROOT}"

vinext="${ROOT}/node_modules/.bin/vinext"
dist_client="${ROOT}/dist/client"
sqlite_prebuild="${ROOT}/node_modules/better-sqlite3/prebuilds/linux-x64.node"

if [[ ! -x "${vinext}" ]]; then
  echo "[ce] node_modules incomplete; running npm ci..."
  npm ci
fi

if [[ ! -f "${sqlite_prebuild}" ]]; then
  echo "[ce] better-sqlite3 prebuild missing; running npm ci..."
  npm ci
fi

if [[ ! -d "${dist_client}" ]]; then
  echo "[ce] production build missing; running npm run build:local..."
  npm run build:local
fi

exec node "${ROOT}/node_modules/vinext/dist/cli.js" start -p 3000 -H 0.0.0.0
