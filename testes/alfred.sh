#!/usr/bin/env bash
# Teste do financeiro dentro do Alfred (alfred-bot/nucleo/financeiro.py) contra o emulador do Firestore.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")/.." && pwd -W)"
mkdir -p /c/tmp/jdk; export JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=C:/tmp/jdk"
cd "$AQUI/firebase"
firebase emulators:exec --only firestore --project demo-financeiro "python \"$AQUI/testes/alfred_test.py\""
