"""IA que entende texto, áudio transcrito e foto de nota. Hoje: Claude Code (`claude -p`) na assinatura,
igual ao Alfred. Para trocar de IA, crie outra classe com o mesmo método `pedir_json` e registre em PROVEDORES."""
import json
import logging
import re
import shutil
import subprocess
import threading

from . import config

log = logging.getLogger("financeiro")
_trava = threading.BoundedSemaphore(2)


_PADROES_SENSIVEIS = (
    (re.compile(r"(?<!\d)\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}(?!\d)"), "[cnpj]"),
    (re.compile(r"(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)|(?<!\d)\d{11}(?!\d)"), "[cpf]"),
    (re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)"), "[cartao]"),
    (re.compile(r"(?i)(?<![\w.+-])[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+"), "[email]"),
    (re.compile(r"(?<!\d)(?:\+55\s*)?\(?\d{2}\)?\s*9?\d{4}[ -]?\d{4}(?!\d)"), "[telefone]"),
    (re.compile(r"(?<!\d)\d{5}-?\d{3}(?!\d)"), "[cep]"),
)


def mascarar(texto):
    """Oculta identificadores e contatos brasileiros sem alterar valores e datas usuais."""
    if texto is None:
        return texto
    texto = str(texto)
    protegidos = []

    def proteger(match):
        protegidos.append(match.group(0))
        return f"FINANCEIROPROTEGIDO{len(protegidos) - 1}"

    texto = re.sub(r"(?i)R\$\s*[-+]?\d[\d.,]*|\b\d{4}-\d{2}-\d{2}\b", proteger, texto)
    texto = re.sub(r"(?<!\d)\d{14}(?!\d)", _cnpj_sem_pontuacao, texto)
    # A ordem evita que sequências longas sejam parcialmente identificadas como CPF.
    for padrao, marcador in _PADROES_SENSIVEIS:
        texto = padrao.sub(marcador, texto)
    texto = re.sub(r"FINANCEIROPROTEGIDO(\d+)", lambda m: protegidos[int(m.group(1))], texto)
    return texto


def _cnpj_sem_pontuacao(match):
    numero = match.group(0)
    digitos = [int(x) for x in numero]
    pesos1 = (5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2)
    pesos2 = (6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2)
    d1 = 0 if sum(a * b for a, b in zip(digitos[:12], pesos1)) % 11 < 2 else 11 - sum(a * b for a, b in zip(digitos[:12], pesos1)) % 11
    d2 = 0 if sum(a * b for a, b in zip(digitos[:13], pesos2)) % 11 < 2 else 11 - sum(a * b for a, b in zip(digitos[:13], pesos2)) % 11
    if digitos[-2:] == [d1, d2]:
        return "[cnpj]"
    return numero


class ErroIA(RuntimeError):
    pass


class ClaudeCLI:
    def pedir_json(self, pedido, modelo="haiku", arquivo=None, tempo_limite=120):
        pedido = mascarar(pedido)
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


    def pedir_texto(self, pedido, modelo="sonnet", tempo_limite=240):
        """Resposta livre (análise, conselho). Sem ferramentas: só os dados que vão no pedido."""
        pedido = mascarar(pedido)
        claude = shutil.which("claude")
        if not claude:
            raise ErroIA("Claude Code não encontrado (comando `claude`).")
        cmd = [claude, "-p", "--model", modelo, "--output-format", "json", "--no-session-persistence",
               "--max-turns", "1", "--tools", ""]
        with _trava:
            try:
                proc = subprocess.run(cmd, input=pedido, capture_output=True, text=True, encoding="utf-8", timeout=tempo_limite)
            except subprocess.TimeoutExpired:
                raise ErroIA("A IA demorou demais.")
        try:
            texto = (json.loads(proc.stdout).get("result") or "").strip()
        except (json.JSONDecodeError, ValueError):
            texto = ""
        if not texto:
            log.error("Resposta da IA vazia: %s %s", proc.stdout[:400], proc.stderr[:300])
            raise ErroIA("A IA não respondeu.")
        return texto

    def pedir_json_livre(self, pedido, modelo="sonnet", tempo_limite=300):
        """Como pedir_texto, mas extrai o JSON da resposta."""
        texto = self.pedir_texto(pedido, modelo=modelo, tempo_limite=tempo_limite)
        try:
            return json.loads(texto[texto.find("{"): texto.rfind("}") + 1])
        except (json.JSONDecodeError, ValueError):
            log.error("JSON inválido da IA: %s", texto[:400])
            raise ErroIA("Não entendi a resposta da IA.")


PROVEDORES = {"claude": ClaudeCLI}


def ia():
    return PROVEDORES[config.IA]()
