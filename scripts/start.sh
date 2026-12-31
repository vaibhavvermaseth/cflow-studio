#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "Starting CFlow Studio GCC+GDB bridge on http://127.0.0.1:4321 ..."
node server/gcc-bridge.mjs &
BRIDGE_PID=$!
trap 'kill "$BRIDGE_PID" 2>/dev/null || true' EXIT INT TERM

echo "Starting CFlow Studio dev server (Desktop + LAN/Android) ..."
npm run dev
