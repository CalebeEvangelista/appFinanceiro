"""Áudio -> texto com faster-whisper local (mesmo esquema do Alfred: modelo baixado uma vez, carregado no 1º áudio)."""
import logging
import threading

from . import config

log = logging.getLogger("financeiro")
_modelo = None
_trava = threading.Lock()


def disponivel():
    try:
        import faster_whisper  # noqa: F401
        return True
    except ImportError:
        return False


def transcrever(caminho):
    global _modelo
    from faster_whisper import WhisperModel
    with _trava:
        if _modelo is None:
            _modelo = WhisperModel(config.WHISPER_MODELO, device="cpu", compute_type="int8",
                                   download_root=str(config.DADOS / "modelos-whisper"))
        partes, _ = _modelo.transcribe(str(caminho), language="pt", vad_filter=True)
        return " ".join(p.text.strip() for p in partes).strip()
