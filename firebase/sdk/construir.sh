#!/usr/bin/env bash
# Gera www/vendor/firebase.js (SDK do Firebase empacotado, sem depender de CDN), igual ao app de treino.
# node_modules fica fora do Google Drive para não sincronizar milhares de arquivos.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
OBRA="${LOCALAPPDATA:-$HOME/AppData/Local}/financeiro-firebase-build"
mkdir -p "$OBRA"
cp "$AQUI/entrada.js" "$OBRA/entrada.js"
cd "$OBRA"
[ -f package.json ] || npm init -y >/dev/null
npm install --no-audit --no-fund firebase@11 esbuild@0.25 >/dev/null
mkdir -p "$AQUI/../../www/vendor"
npx esbuild entrada.js --bundle --minify --format=iife --target=es2019 --outfile="$AQUI/../../www/vendor/firebase.js"
echo "OK: www/vendor/firebase.js"
