"""IA que entende texto, áudio transcrito e foto de nota. Hoje: Claude Code (`claude -p`) na assinatura,
igual ao Alfred. Para trocar de IA, crie outra classe com o mesmo método `pedir_json` e registre em PROVEDORES."""
import json
import logging
import shutil
import subprocess
import threading

from . import config

log = logging.getLogger("financeiro")
_trava = threading.BoundedSemaphore(2)


class ErroIA(RuntimeError):
    pass


class ClaudeCLI:
    def pedir_json(self, pedido, modelo="haiku", arquivo=None, tempo_limite=120):
        claude = shutil.which("claude")
        if not claude:
            raise ErroIA("Claude Code não encontrado (comando `claude`).")
        cmd = [claude, "-p", "--model", modelo, "--output-format", "json", "--no-session-persistence", "--max-turns", "3"]
        if arquivo:   # foto (jpg/png) ou PDF da nota: o Claude lê com a ferramenta Read
            cmd += ["--allowedTools", "Read", "--add-dir", str(arquivo.parent)]
            pedido += f"\n\nO arquivo da nota está em: {arquivo}"
        else:
            cmd += ["--tools", ""]
        with _trava:
            try:
                proc = subprocess.run(cmd, input=pedido, capture_output=True, text=True, encoding="utf-8", timeout=tempo_limite)
            except subprocess.TimeoutExpired:
                raise ErroIA("A IA demorou demais.")
        try:
            dados = json.loads(proc.stdout)
            texto = (dados.get("result") or "").strip()
            texto = texto[texto.find("{"): texto.rfind("}") + 1]
            return json.loads(texto)
        except (json.JSONDecodeError, ValueError):
            log.error("Resposta da IA inválida: %s %s", proc.stdout[:400], proc.stderr[:300])
            raise ErroIA("Não entendi a resposta da IA.")


PROVEDORES = {"claude": ClaudeCLI}


def ia():
    return PROVEDORES[config.IA]()
