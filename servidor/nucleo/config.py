"""Configuração do servidor, lida do ambiente (.env)."""
import os
from pathlib import Path

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:
    pass

RAIZ = Path(__file__).resolve().parent.parent
DADOS = Path(os.getenv("FIN_DADOS", RAIZ / "dados"))
DADOS.mkdir(parents=True, exist_ok=True)
CALCULO_JS = RAIZ.parent / "www" / "financas.js"   # os mesmos cálculos e o mesmo leitor de texto do app

PROJETO = os.getenv("FIREBASE_PROJECT_ID", "meu-app-financeiro-437db")
CREDENCIAL = os.getenv("FIN_CREDENCIAL", "")   # chave da conta de serviço (JSON); vazio = credencial padrão do Google
UIDS_PERMITIDOS = [u.strip() for u in os.getenv("UIDS_PERMITIDOS", "uDapZbcsw0MwG8k4pxwxr9XbMA03").split(",") if u.strip()]
CANAIS = [c.strip() for c in os.getenv("CANAIS", "telegram").split(",") if c.strip()]

TELEGRAM_TOKEN = os.getenv("TELEGRAM_TOKEN", "")
TELEGRAM_PERMITIDOS = {int(x) for x in os.getenv("TELEGRAM_PERMITIDOS", "").split(",") if x.strip()}

IA = os.getenv("IA", "claude")
MODELOS = {"texto": os.getenv("IA_MODELO_RAPIDO", "haiku"), "visao": os.getenv("IA_MODELO_VISAO", "sonnet"),
           "analise": os.getenv("IA_MODELO_ANALISE", "sonnet"),     # perguntas livres e lentes do resumo mensal
           "sintese": os.getenv("IA_MODELO_SINTESE", "opus")}       # quem junta as lentes no parecer do mês
WHISPER_MODELO = os.getenv("WHISPER_MODELO", "small")

CODIGO_VALIDADE_MIN = 10        # código de vínculo do app
PROCESSANDO_PRESO_MIN = 10      # entrada em 'processando' há mais tempo que isso volta para a fila ao iniciar
