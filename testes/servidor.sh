#!/usr/bin/env bash
# Teste de ponta a ponta do servidor contra o emulador do Firestore (precisa de Java, Firebase CLI, Python com firebase-admin).
set -euo pipefail
AQUI="$(cd "$(dirname "$0")/.." && pwd -W)"
mkdir -p /c/tmp/jdk; export JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=C:/tmp/jdk"
cd "$AQUI/firebase"
firebase emulators:exec --only firestore --project demo-financeiro "python \"$AQUI/testes/servidor_test.py\""
