"""Usa os MESMOS cálculos do app (www/financas.js) chamando o Node. Uma fonte só para juros, contas, resumo
e para o leitor de texto ("almoço 42 no cartão")."""
import datetime as dt
import json
import shutil
import subprocess

from . import config

# chamadas: [[funcao, args], ...] -> [resultado, ...]  (várias de uma vez = um processo Node só)
_PONTE = """
const F = require(process.argv[1]);
let e = ''; process.stdin.on('data', (c) => e += c).on('end', () => {
  process.stdout.write(JSON.stringify(JSON.parse(e).map(([f, a]) => F[f](...a))));
});
"""


def _json(v):
    """Datas do Firestore (DatetimeWithNanoseconds) e afins viram texto ISO; o cálculo não usa esses campos."""
    if isinstance(v, (dt.datetime, dt.date)):
        return v.isoformat()
    return str(v)


def varias(chamadas):
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node não encontrado: os cálculos ficam em www/financas.js.")
    proc = subprocess.run([node, "-e", _PONTE, str(config.CALCULO_JS)],
                          input=json.dumps([[f, list(a)] for f, a in chamadas], default=_json),
                          capture_output=True, text=True, encoding="utf-8", timeout=20)
    if proc.returncode != 0:
        raise RuntimeError(f"Cálculo falhou: {proc.stderr[:300]}")
    return json.loads(proc.stdout)


def chamar(funcao, *args):
    return varias([(funcao, args)])[0]


def formatar(centavos):
    s = f"{centavos / 100:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"R$ {s}"
