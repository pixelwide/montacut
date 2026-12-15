#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[1/4] npm run check"
npm run check

echo "[2/4] npm test"
npm test

echo "[3/4] npm run build:web"
npm run build:web

echo "[4/4] (cd engine && cargo test --workspace)"
(cd "$ROOT_DIR/engine" && cargo test --workspace)

echo "ALL CHECKS PASSED"
