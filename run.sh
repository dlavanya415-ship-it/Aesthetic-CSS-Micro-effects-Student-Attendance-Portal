#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "[1/3] Validating config, security rules, and pure static assets..."
node scripts/validate.mjs

echo "[2/3] Running automated edge-case and 50,000-record timing budget tests..."
node --test tests/microEffectsEngine.test.mjs

if [[ "${1:-}" == "--check" ]]; then
  echo "Checks complete (server launch skipped due to --check)."
  exit 0
fi

echo "[3/3] Starting zero-dependency static server on http://${HOST:-127.0.0.1}:${PORT:-4173}/ ..."
exec node scripts/serve.mjs
