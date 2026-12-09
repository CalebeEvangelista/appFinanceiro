"""Firestore pelo Admin SDK. ATENÇÃO: o Admin SDK não passa pelas regras; por isso:
- só uids de config.UIDS_PERMITIDOS são atendidos;
- todo lançamento passa por validar_lancamento() (o espelho das regras) antes de gravar.
Sem Firebase Storage: anexos do app ficam em usuarios/{uid}/anexos/{entradaId} (base64) e são apagados após a leitura.
"""
import base64
import datetime as dt
import logging
import re

import firebase_admin
from firebase_admin import credentials, firestore

from . import config

log = logging.getLogger("financeiro")
_db = None


def iniciar():
    """Conecta num app do Firebase com nome próprio ("financeiro"): dentro do Alfred já existe o app padrão
    (o do Oráculo, outro projeto), e os dois convivem. Credencial: FIN_CREDENCIAL (chave da conta de serviço)
    ou, sem ela, a padrão do Google (GOOGLE_APPLICATION_CREDENTIALS)."""
    global _db
    if _db is None:
        cred = (credentials.Certificate(config.CREDENCIAL) if config.CREDENCIAL
                else credentials.ApplicationDefault())
        try:
            app = firebase_admin.get_app("financeiro")
        except ValueError:
            app = firebase_admin.initialize_app(cred, {"projectId": config.PROJETO}, name="financeiro")
        _db = firestore.client(app)
    return _db


def db():
    return iniciar()


AGORA = firestore.SERVER_TIMESTAMP


def permitido(uid):
    return bool(uid) and uid in config.UIDS_PERMITIDOS


def usuario(uid):
    if not permitido(uid):
        raise PermissionError("usuário não permitido")
    return db().collection("usuarios").document(uid)


# ---------- vínculo de chats ----------
def _chave_chat(canal, chat_id):
    return f"{canal}_{chat_id}"


def uid_do_chat(canal, chat_id):
    """Dono do chat, ou None. O índice chats/ é só do servidor; o vínculo visível ao app fica em usuarios/{uid}/vinculos/{canal}
    (se o app apagar esse documento = desvincular, o índice é ignorado e limpo aqui)."""
    snap = db().collection("chats").document(_chave_chat(canal, chat_id)).get()
    if not snap.exists:
        return None
    uid = snap.to_dict().get("uid")
    if not permitido(uid) or not usuario(uid).collection("vinculos").document(canal).get().exists:
        snap.reference.delete()
        return None
    return uid


def vincular(canal, codigo, chat_id, nome=""):
    """Troca o código de 6 dígitos (criado no app) pelo vínculo. Devolve o uid ou None."""
    if not re.fullmatch(r"\d{6}", codigo or ""):
        return None
    ref = db().collection("codigos").document(codigo)
    snap = ref.get()
    if not snap.exists:
        return None
    d = snap.to_dict()
    ref.delete()   # código vale uma tentativa só
    idade = dt.datetime.now(dt.timezone.utc) - d["criadoEm"]
    if d.get("canal") != canal or idade > dt.timedelta(minutes=config.CODIGO_VALIDADE_MIN) or not permitido(d.get("uid")):
        return None
    lote = db().batch()
    lote.set(db().collection("chats").document(_chave_chat(canal, chat_id)), {"uid": d["uid"], "criadoEm": AGORA})
    lote.set(usuario(d["uid"]).collection("vinculos").document(canal), {"chatId": chat_id, "nome": nome, "vinculadoEm": AGORA})
    lote.commit()
    return d["uid"]


# ---------- entradas ----------
def criar_entrada(uid, canal, tipo, texto=None, meta=None):
    ref = usuario(uid).collection("entradas").document()
    ref.set({k: v for k, v in {"canal": canal, "tipo": tipo, "texto": texto, "meta": meta or {},
                               "status": "pendente", "criadoEm": AGORA}.items() if v is not None})
    return ref


def ler_anexo(entrada_ref):
    """(bytes, mime) do anexo de uma entrada do app, ou (None, None)."""
    snap = entrada_ref.parent.parent.collection("anexos").document(entrada_ref.id).get()
    if not snap.exists:
        return None, None
    d = snap.to_dict()
    return base64.b64decode(d["dados"]), d.get("mime")


def apagar_anexo(entrada_ref):
    entrada_ref.parent.parent.collection("anexos").document(entrada_ref.id).delete()


# ---------- lançamentos ----------
TIPOS, FORMAS = {"despesa", "receita", "transferencia"}, {"pix", "cartao", "debito", "dinheiro", "boleto", None}
DATA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def validar_lancamento(d, categorias_ids):
    """Espelho das regras do Firestore para o que o servidor grava. Devolve o dict limpo ou levanta ValueError."""
    if d.get("tipo") not in TIPOS:
        raise ValueError("tipo inválido")
    valor = d.get("valor")
    if not isinstance(valor, int) or not (0 < valor <= 100_000_000_000):
        raise ValueError("valor inválido")
    if not isinstance(d.get("data"), str) or not DATA_RE.match(d["data"]):
        raise ValueError("data inválida")
    try:
        dt.date.fromisoformat(d["data"])
    except ValueError as erro:
        raise ValueError("data inválida") from erro
    limpo = {"tipo": d["tipo"], "valor": valor, "data": d["data"],
             "descricao": str(d.get("descricao") or "")[:200] or ("Receita" if d["tipo"] == "receita" else "Gasto"),
             "categoria": d.get("categoria") if d.get("categoria") in categorias_ids else "outros",
             "forma": d.get("forma") if d.get("forma") in FORMAS else None}
    if d.get("ambito") in ("pessoal", "empresa"):
        limpo["ambito"] = d["ambito"]
    if d["tipo"] == "transferencia":
        for campo in ("de", "para"):
            if isinstance(d.get(campo), str) and d[campo]:
                limpo[campo] = d[campo][:128]
    if d.get("forma") == "cartao" and isinstance(d.get("cartaoId"), str) and d["cartaoId"]:
        limpo["cartaoId"] = d["cartaoId"][:128]
    if d["tipo"] == "transferencia" and d.get("subtipo") in {"reserva", "investimento", "fatura", "emprestimo", "entre_contas", "outro"}:
        limpo["subtipo"] = d["subtipo"]
    if d.get("origem"):
        limpo["origem"] = str(d["origem"])[:40]
    return limpo


@firestore.transactional
def _confirmar(tx, entrada_ref, ajustes, categorias_ids):
    snap = entrada_ref.get(transaction=tx)
    e = snap.to_dict() if snap.exists else None
    if not e or e.get("status") != "interpretado":
        return None
    dados = validar_lancamento({**e["interpretacao"], **(ajustes or {}), "origem": f"{e['canal']}_{e['tipo']}"}, categorias_ids)
    lanc_ref = entrada_ref.parent.parent.collection("lancamentos").document(entrada_ref.id)   # id = id da entrada
    tx.create(lanc_ref, {**dados, "entradaId": entrada_ref.id, "criadoEm": AGORA, "atualizadoEm": AGORA})
    tx.update(entrada_ref, {"status": "confirmado", "lancamentoId": entrada_ref.id, "atualizadoEm": AGORA})
    return dados


def confirmar_entrada(entrada_ref, ajustes=None):
    """Cria o lançamento da entrada uma vez só (transação + id fixo). Devolve os dados gravados ou None se já foi."""
    uid = entrada_ref.parent.parent.id
    ids = {c["id"] for c in categorias(uid)}
    return _confirmar(db().transaction(), entrada_ref, ajustes, ids)


def descartar_entrada(entrada_ref):
    @firestore.transactional
    def _f(tx):
        e = entrada_ref.get(transaction=tx).to_dict() or {}
        if e.get("status") in ("interpretado", "erro"):
            tx.update(entrada_ref, {"status": "descartado", "atualizadoEm": AGORA})
            return True
        return False
    return _f(db().transaction())


def categorias(uid):
    """Categorias do usuário; sem nenhuma cadastrada, as padrão (as mesmas do app, de www/financas.js)."""
    docs = usuario(uid).collection("categorias").get()
    return [{"id": d.id, **d.to_dict()} for d in docs] or categorias_padrao()


_PADRAO = None


def categorias_padrao():
    global _PADRAO
    if _PADRAO is None:
        import json
        import shutil
        import subprocess
        out = subprocess.run([shutil.which("node"), "-e",
                              "process.stdout.write(JSON.stringify(require(process.argv[1]).CATEGORIAS_PADRAO))",
                              str(config.CALCULO_JS)], capture_output=True, text=True, encoding="utf-8", timeout=20, check=True)
        _PADRAO = json.loads(out.stdout)
    return _PADRAO
