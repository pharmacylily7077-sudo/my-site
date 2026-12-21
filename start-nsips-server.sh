#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
NSIPS_DIR="${NSIPS_DIR:-$SCRIPT_DIR/nsips-sample}"
PORT="${PORT:-3000}"

exec node "$SCRIPT_DIR/server.js" --nsips-dir "$NSIPS_DIR" --port "$PORT"
