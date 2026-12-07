"""Processador único das entradas (qualquer canal), com fila.

Ciclo: pendente -> processando -> interpretado | erro. Depois o usuário confirma (vira lançamento) ou descarta.
- Entradas do app: um ouvinte por usuário permitido (usuarios/{uid}/entradas, status 'pendente') só ENFILEIRA;
  um trabalhador processa uma de cada vez (o servidor caseiro tem pouca RAM e a IA é a mesma assinatura do Alfred).
- Entradas do Telegram: o canal já tem o arquivo em mãos e chama processar() direto (em thread).
- Ao iniciar: o que ficou em 'processando' há mais de PROCESSANDO_PRESO_MIN (servidor caiu no meio) volta para a fila.
"""
import datetime as dt
import logging
import mimetypes
import queue
import tempfile
import threading
from pathlib import Path

from google.cloud.firestore_v1.base_query import FieldFilter

from . import banco, config, interpretar, transcrever

log = logging.getLogger("financeiro")
_fila = queue.Queue()
_na_fila = set()
_trava = threading.Lock()
EXT = {"audio/webm": ".webm", "audio/ogg": ".ogg", "audio/mp4": ".m4a", "audio/mpeg": ".mp3", "audio/aac": ".aac",
       "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "application/pdf": ".pdf"}


@banco.firestore.transactional
def _pegar(tx, ref):
    """Marca 'processando' só se ainda estiver pendente (evita dois processamentos da mesma entrada)."""
    snap = ref.get(transaction=tx)
    if not snap.exists or snap.get("status") != "pendente":
        return None
    tx.update(ref, {"status": "processando", "atualizadoEm": banco.AGORA})
    return snap.to_dict()


def processar(entrada_ref, arquivo=None):
    """Interpreta uma entrada. 'arquivo' = (Path, mime) quando o canal já tem o arquivo (Telegram).
    Devolve a interpretação (dict) ou None se deu erro / já estava sendo processada."""
    e = _pegar(banco.db().transaction(), entrada_ref)
    if e is None:
        return None
    uid = entrada_ref.parent.parent.id
    try:
        cats = banco.categorias(uid)
        texto = e.get("texto")
        with tempfile.TemporaryDirectory() as tmp:
            if arquivo is None and e.get("anexo"):
                conteudo, mime = banco.ler_anexo(entrada_ref)
                if conteudo is None:
                    raise RuntimeError("O arquivo ainda não chegou. Tente de novo em instantes.")
                caminho = Path(tmp) / ("anexo" + EXT.get(mime, mimetypes.guess_extension(mime or "") or ""))
                caminho.write_bytes(conteudo)
                arquivo = (caminho, mime)
            nota, transcricao = None, None
            if arquivo and e["tipo"] == "audio":
                if not transcrever.disponivel():
                    raise RuntimeError("Transcrição de áudio não instalada no servidor (faster-whisper).")
                transcricao = transcrever.transcrever(arquivo[0])
                if not transcricao:
                    raise RuntimeError("Não entendi o áudio. Tente falar de novo ou escrever.")
                texto = transcricao
            elif arquivo:
                nota = arquivo[0]
            r = interpretar.interpretar(cats, texto=texto, arquivo=nota)
        if not r or not r.get("valor"):
            raise RuntimeError('Não achei um valor. Tente: "almoço 42 no cartão".')
        upd = {"status": "interpretado", "interpretacao": r, "atualizadoEm": banco.AGORA}
        if transcricao:
            upd["transcricao"] = transcricao
        entrada_ref.update(upd)
        if e.get("anexo"):
            banco.apagar_anexo(entrada_ref)   # a nota/áudio não fica guardado: só o lançamento
        return r
    except Exception as erro:  # noqa: BLE001 - o erro vai para a entrada; o usuário vê e pode tentar de novo
        log.warning("Entrada %s com erro: %s", entrada_ref.path, erro)
        entrada_ref.update({"status": "erro", "erro": str(erro)[:300], "atualizadoEm": banco.AGORA})
        return None


def _trabalhador():
    while True:
        ref = _fila.get()
        try:
            processar(ref)
        except Exception:
            log.exception("Falha inesperada em %s", ref.path)
        finally:
            with _trava:
                _na_fila.discard(ref.path)
            _fila.task_done()


def enfileirar(ref):
    with _trava:
        if ref.path in _na_fila:
            return
        _na_fila.add(ref.path)
    _fila.put(ref)


def retomar_presas(uid):
    limite = dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=config.PROCESSANDO_PRESO_MIN)
    presas = banco.usuario(uid).collection("entradas").where(filter=FieldFilter("status", "==", "processando")).get()
    for s in presas:
        quando = s.to_dict().get("atualizadoEm") or s.to_dict().get("criadoEm")
        if quando is None or quando < limite:
            s.reference.update({"status": "pendente", "atualizadoEm": banco.AGORA})
            log.info("Entrada presa de volta à fila: %s", s.reference.path)


def ouvir_app():
    """Um ouvinte por usuário permitido; só entradas do app (as do Telegram o canal processa)."""
    threading.Thread(target=_trabalhador, daemon=True, name="processador").start()
    ouvintes = []
    for uid in banco.config.UIDS_PERMITIDOS:
        retomar_presas(uid)
        q = (banco.usuario(uid).collection("entradas")
             .where(filter=FieldFilter("status", "==", "pendente")))

        def mudou(snaps, mudancas, _):
            for m in mudancas:
                d = m.document.to_dict()
                if m.type.name in ("ADDED", "MODIFIED") and d.get("status") == "pendente" and d.get("canal") == "app":
                    enfileirar(m.document.reference)
        ouvintes.append(q.on_snapshot(mudou))
    return ouvintes
