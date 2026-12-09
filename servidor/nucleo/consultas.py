"""Respostas de consulta prontas (resumo, contas, empréstimos) em HTML simples.
Ficam fora do canal para qualquer canal (Telegram hoje, WhatsApp/e-mail depois) reaproveitar."""
import datetime as dt
import html

from google.cloud.firestore_v1.base_query import FieldFilter

from . import banco, calculo


def _e(s):
    return html.escape(str(s or ""))


def _hoje():
    return dt.date.today().isoformat()


def resumo(uid, hoje=None):
    hoje = hoje or _hoje(); mes = hoje[:7]
    u = banco.usuario(uid)
    desde = calculo.chamar("somarMeses", mes, -1) + "-01"
    lanc = [dict(d.to_dict(), id=d.id) for d in u.collection("lancamentos").where(filter=FieldFilter("data", ">=", desde)).get()
            if d.to_dict().get("tipo") != "transferencia"]
    contas = [d.to_dict() for d in u.collection("contasFixas").get()]
    emps = [d.to_dict() for d in u.collection("emprestimos").where(filter=FieldFilter("status", "==", "aberto")).get()]
    perfil = u.get().to_dict() or {}
    nomes = {c["id"]: c.get("nome", c["id"]) for c in banco.categorias(uid)}
    r = calculo.chamar("resumoDoMes", {"lancamentos": lanc, "contas": contas, "emprestimos": emps, "mes": mes,
                                       "dataHoje": hoje, "orcamento": perfil.get("orcamentoMensal", 0)})
    txt = [f"<b>Gasto no mês: {_e(calculo.formatar(r['gasto']))}</b>"]
    if r["orcamento"]:
        txt.append(f"{round(r['usoOrcamento'] * 100)}% do orçamento de {_e(calculo.formatar(r['orcamento']))}")
    for c in r["categorias"][:3]:
        txt.append(f"· {_e(nomes.get(c['categoria'], c['categoria']))}: {_e(calculo.formatar(c['valor']))}")
    proximas = sorted(r["contas"]["proximas"], key=lambda c: (c["status"] != "vencida", c["vencimento"]))
    for c in proximas:
        quando = "VENCIDA" if c["status"] == "vencida" else f"vence {c['vencimento'][8:]}/{c['vencimento'][5:7]}"
        txt.append(f"Conta: {_e(c['conta']['nome'])} {_e(calculo.formatar(c['conta']['valor']))} {quando}")
    if r["aReceber"]["total"]:
        txt.append(f"A receber: {_e(calculo.formatar(r['aReceber']['total']))} de {r['aReceber']['pessoas']} pessoa(s)")
    return "\n".join(txt)


def contas(uid, hoje=None):
    hoje = hoje or _hoje()
    lista = calculo.chamar("contasDoMes", [d.to_dict() for d in banco.usuario(uid).collection("contasFixas").get()],
                           hoje[:7], hoje)
    lista.sort(key=lambda c: ({"vencida": 0, "vence-logo": 1, "aberta": 2, "paga": 3}[c["status"]], c["vencimento"]))
    marca = {"paga": "✓", "vencida": "⚠", "vence-logo": "→", "aberta": "·"}
    return "\n".join(f"{marca[c['status']]} dia {c['vencimento'][8:]} {_e(c['conta']['nome'])} "
                     f"{_e(calculo.formatar(c['conta']['valor']))}" for c in lista) or "Nenhuma conta fixa cadastrada."


def emprestimos(uid, hoje=None):
    hoje = hoje or _hoje()
    emps = [d.to_dict() for d in banco.usuario(uid).collection("emprestimos")
            .where(filter=FieldFilter("status", "==", "aberto")).get()]
    sits = calculo.varias([("situacaoEmprestimo", (e, hoje)) for e in emps]) if emps else []
    return "\n".join(f"{_e(e['pessoa'])}: {_e(calculo.formatar(s['saldo']))} (emprestou {_e(calculo.formatar(e['valor']))})"
                     for e, s in zip(emps, sits)) or "Ninguém te deve nada."
