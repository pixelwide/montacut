#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[1/5] npm run check"
npm run check

echo "[2/5] npm test"
npm test

echo "[3/5] npm run test:scripts"
npm run test:scripts

echo "[4/5] npm run build:web"
npm run build:web

echo "[5/5] (cd engine && cargo test --workspace)"
(cd "$ROOT_DIR/engine" && cargo test --workspace)

echo "ALL CHECKS PASSED"
