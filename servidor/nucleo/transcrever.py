"""Áudio -> texto com faster-whisper local (mesmo esquema do Alfred: modelo baixado uma vez, carregado no 1º áudio)."""
import logging
import threading

from . import config

log = logging.getLogger("financeiro")
_modelo = None
_trava = threading.Lock()
# Quem hospeda o financeiro pode emprestar a própria transcrição (o Alfred já tem o Whisper carregado):
# externo(caminho) -> texto. Assim o servidor não carrega um segundo modelo na memória.
externo = None


def disponivel():
    if externo is not None:
        return True
    try:
        import faster_whisper  # noqa: F401
        return True
    except ImportError:
        return False


def transcrever(caminho):
    global _modelo
    if externo is not None:
        return (externo(caminho) or "").strip()
    from faster_whisper import WhisperModel
    with _trava:
        if _modelo is None:
            _modelo = WhisperModel(config.WHISPER_MODELO, device="cpu", compute_type="int8",
                                   download_root=str(config.DADOS / "modelos-whisper"))
        partes, _ = _modelo.transcribe(str(caminho), language="pt", vad_filter=True)
        return " ".join(p.text.strip() for p in partes).strip()
