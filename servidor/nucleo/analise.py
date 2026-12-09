"""Inteligência sobre os dados: retrato compacto do dinheiro, perguntas livres ("onde gasto mais?"),
avisos do dia e o resumo mensal com painel de lentes (várias IAs olham o mês, uma junta num parecer).

Números são SEMPRE calculados aqui (Python/financas.js); a IA só interpreta e sugere. Assim ela não inventa valor.
resumos/{AAAA-MM}: o app cria {status:'pedido'}; o servidor marca 'processando' e grava 'pronto' (ou 'erro').
"""
import datetime as dt
import json
import logging
import threading
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from google.cloud.firestore_v1.base_query import FieldFilter

from . import banco, calculo, config, ia

log = logging.getLogger("financeiro")
ao_resumo_pronto = None   # o canal (Alfred) liga aqui para mandar o parecer no Telegram: f(uid, mes, texto)


def _hoje():
    return dt.date.today().isoformat()


def _r(c):
    return round((c or 0) / 100, 2)   # centavos -> reais (a IA lê melhor)


def _docs(ref):
    return [dict(d.to_dict(), id=d.id) for d in ref.get()]


def _cartoes(ref):
    """Cartões com 'desde' (data do cadastro): fatura que fechou antes disso não vira cobrança atrasada."""
    lista = _docs(ref)
    for c in lista:
        if not c.get("desde"):
            criado = c.get("criadoEm")
            c["desde"] = criado.strftime("%Y-%m-%d") if hasattr(criado, "strftime") else dt.date.today().isoformat()
    return lista


def _carregar(uid, desde):
    u = banco.usuario(uid)
    return {
        "lanc": _docs(u.collection("lancamentos").where(filter=FieldFilter("data", ">=", desde))),
        "contas": _docs(u.collection("contasFixas")),
        "emps": _docs(u.collection("emprestimos")),
        "agenda": _docs(u.collection("agenda")),
        "patrimonio": _docs(u.collection("patrimonio")),
        "patrimonioHist": _docs(u.collection("patrimonioHist").where(filter=FieldFilter("mes", ">=", desde[:7]))),
        "cartoes": _cartoes(u.collection("cartoes")),
        "perfil": u.get().to_dict() or {},
        "cats": {c["id"]: c.get("nome", c["id"]) for c in banco.categorias(uid)},
    }


# ---------- números ----------
def numeros_do_mes(lanc, mes, cats):
    do_mes = [l for l in lanc if (l.get("data") or "")[:7] == mes and l.get("tipo") != "transferencia"]
    gasto = sum(l.get("valor", 0) for l in do_mes if l.get("tipo") == "despesa")
    receita = sum(l.get("valor", 0) for l in do_mes if l.get("tipo") == "receita")
    por_cat = defaultdict(int)
    por_forma = defaultdict(int)
    por_desc = defaultdict(lambda: [0, 0])
    for l in do_mes:
        if l.get("tipo") == "receita":
            continue
        por_cat[cats.get(l.get("categoria"), l.get("categoria") or "outros")] += l.get("valor", 0)
        por_forma[l.get("forma") or "não informado"] += l.get("valor", 0)
        chave = (l.get("descricao") or "-").strip().lower()[:40]
        por_desc[chave][0] += l.get("valor", 0)
        por_desc[chave][1] += 1
    por_ambito = {}
    for ambito in ("pessoal", "empresa"):
        lista = [l for l in do_mes if l.get("ambito", "pessoal") == ambito]
        g = sum(l.get("valor", 0) for l in lista if l.get("tipo") == "despesa")
        r = sum(l.get("valor", 0) for l in lista if l.get("tipo") == "receita")
        por_ambito[ambito] = {"gasto": g, "receita": r, "sobra": r - g}
    return {
        "mes": mes, "gasto": gasto, "receita": receita, "sobra": receita - gasto,
        "taxaPoupanca": round((receita - gasto) / receita, 3) if receita else None,
        "lancamentos": len(do_mes),
        "categorias": sorted(([k, v] for k, v in por_cat.items()), key=lambda x: -x[1]),
        "formas": sorted(([k, v] for k, v in por_forma.items()), key=lambda x: -x[1]),
        "maiores": sorted(([k, v[0], v[1]] for k, v in por_desc.items()), key=lambda x: -x[1])[:12],
        "porAmbito": por_ambito,
    }


def _reais(valor):
    return round((valor or 0) / 100, 2)


def _reais_recursivo(dados):
    """Converte valores monetários conhecidos de centavos para reais em resultados do financas.js."""
    monetarios = {"ativos", "dividas", "aReceber", "liquido", "saldo", "saldoPrevisto", "valor", "total", "limite",
                  "aberta", "fechada", "fatura", "uso", "receita", "recebido", "gasto", "despesa", "aPagar",
                  "realizado", "ritmo", "projecao", "minimo", "maximo"}
    if isinstance(dados, dict):
        return {k: (_reais(v) if k in monetarios and isinstance(v, (int, float)) else
                    {tipo: _reais(saldo) if isinstance(saldo, (int, float)) else _reais_recursivo(saldo)
                     for tipo, saldo in v.items()} if k == "porTipo" and isinstance(v, dict) else
                    _reais_recursivo(v) if isinstance(v, (dict, list)) else v)
                for k, v in dados.items()}
    if isinstance(dados, list):
        return [_reais_recursivo(v) for v in dados]
    return dados


def _patrimonio_atual(contas, emprestimos, hoje):
    ativos = sum(c.get("saldo", 0) for c in contas if c.get("tipo") != "divida")
    dividas = sum(c.get("saldo", 0) for c in contas if c.get("tipo") == "divida")
    por_tipo = defaultdict(int)
    for conta in contas:
        por_tipo[conta.get("tipo") or "outro"] += conta.get("saldo", 0)
    a_receber = sum(calculo.chamar("situacaoEmprestimo", e, hoje).get("saldo", 0) for e in emprestimos
                    if (e.get("status") or "aberto") not in ("quitado", "perdido"))
    return {"ativos": _reais(ativos), "dividas": _reais(dividas), "aReceber": _reais(a_receber),
            "liquido": _reais(ativos - dividas + a_receber), "porTipo": {k: _reais(v) for k, v in por_tipo.items()}}


def _faturas_fallback(cartoes, lanc, hoje):
    """Resumo simples caso a versão local de financas.js ainda não tenha faturas()."""
    out = []
    mes = hoje[:7]
    for cartao in cartoes:
        fechamento = int(cartao.get("fechamentoDia", 31))
        vencimento = int(cartao.get("vencimentoDia", 1))
        por_ref = defaultdict(int)
        for lancamento in lanc:
            data = lancamento.get("data") or ""
            if lancamento.get("tipo") != "despesa" or lancamento.get("forma") != "cartao" or lancamento.get("cartaoId") != cartao.get("id"):
                continue
            ref = data[:7] if int(data[8:10]) <= fechamento else calculo.chamar("somarMeses", data[:7], 1)
            por_ref[ref] += lancamento.get("valor", 0)
        pagas = cartao.get("pagas") or {}
        minimo = calculo.chamar("somarMeses", mes, -1)
        maximo = calculo.chamar("somarMeses", mes, 1)
        for ref, total in sorted(por_ref.items()):
            if ref < minimo or ref > maximo or not total or ref in pagas:
                continue
            dia_fechamento = min(fechamento, calculo.chamar("diasNoMes", ref))
            fechou = ref < mes or ref == mes and int(hoje[8:10]) >= dia_fechamento
            mes_vencimento = ref if vencimento > fechamento else calculo.chamar("somarMeses", ref, 1)
            dia_vencimento = min(vencimento, calculo.chamar("diasNoMes", mes_vencimento))
            out.append({"cartao": cartao.get("nome"), "referencia": ref, "total": _reais(total),
                        "vence": f"{mes_vencimento}-{dia_vencimento:02d}", "status": "fechada" if fechou else "aberta"})
    return out


def retrato(uid, hoje=None, meses=6):
    """Tudo que a IA precisa saber, em reais, sem ids nem dados de pessoas além do primeiro nome."""
    hoje = hoje or _hoje()
    mes = hoje[:7]
    lista_meses = calculo.varias([("somarMeses", (mes, -k)) for k in range(meses - 1, -1, -1)])
    d = _carregar(uid, lista_meses[0] + "-01")
    d["lanc"] = [l for l in d["lanc"] if (l.get("data") or "") <= hoje]   # mês fechado: nada depois da data de referência
    d["patrimonioHist"] = [h for h in d["patrimonioHist"] if h.get("mes") in lista_meses]
    hist = [numeros_do_mes(d["lanc"], m, d["cats"]) for m in lista_meses]
    emps_abertos = [e for e in d["emps"] if (e.get("status") or "aberto") == "aberto"]
    avisos_dados = {"contas": d["contas"], "emprestimos": d["emps"], "agenda": d["agenda"], "dataHoje": hoje,
                    "cartoes": d["cartoes"], "lancamentos": d["lanc"], "categorias": d["cats"]}
    res = calculo.varias([("contasDoMes", (d["contas"], mes, hoje)),
                          ("avisos", (avisos_dados,))]
                         + [("situacaoEmprestimo", (e, hoje)) for e in emps_abertos])
    contas, avs, sits = res[0], res[1], res[2:]
    somas_ambito = {}
    for ambito in ("pessoal", "empresa"):
        ls = [l for l in d["lanc"] if (l.get("data") or "")[:7] == mes and l.get("tipo") != "transferencia"
              and l.get("ambito", "pessoal") == ambito]
        gasto_a = sum(l.get("valor", 0) for l in ls if l.get("tipo") == "despesa")
        receita_a = sum(l.get("valor", 0) for l in ls if l.get("tipo") == "receita")
        somas_ambito[ambito] = {"gasto": _r(gasto_a), "receita": _r(receita_a), "sobra": _r(receita_a - gasto_a)}
    try:
        patrimonio = _reais_recursivo(calculo.chamar("patrimonio", {"contas": d["patrimonio"], "emprestimos": d["emps"], "dataHoje": hoje}))
    except Exception:  # financas.js anterior ainda não exporta patrimônio()
        patrimonio = _patrimonio_atual(d["patrimonio"], d["emps"], hoje)
    try:
        faturas = _reais_recursivo(calculo.chamar("faturas", {"cartoes": d["cartoes"], "lancamentos": d["lanc"], "dataHoje": hoje}))
    except Exception:  # financas.js anterior ainda não exporta faturas()
        faturas = _faturas_fallback(d["cartoes"], d["lanc"], hoje)
    previsao = None
    projecao = None
    dados_mes = {"lancamentos": d["lanc"], "contas": d["contas"], "emprestimos": d["emps"], "agenda": d["agenda"],
                 "cartoes": d["cartoes"], "dataHoje": hoje}
    try:
        previsao = _reais_recursivo(calculo.chamar("previsaoMes", dados_mes))
    except Exception:  # opcional até o cálculo chegar a www/financas.js
        pass
    try:
        projecao = _reais_recursivo(calculo.chamar("projecaoMes", dados_mes))
    except Exception:  # opcional até o cálculo chegar a www/financas.js
        pass
    return {
        "hoje": hoje,
        "totaisPorAmbito": somas_ambito,
        "orcamentoMensal": _r(d["perfil"].get("orcamentoMensal", 0)),
        "meses": [{"mes": h["mes"], "gasto": _r(h["gasto"]), "receita": _r(h["receita"]), "sobra": _r(h["sobra"]),
                   "taxaPoupanca": h["taxaPoupanca"], "lancamentos": h["lancamentos"],
                   "categorias": [[c, _r(v)] for c, v in h["categorias"][:8]],
                   "formas": [[f, _r(v)] for f, v in h["formas"]],
                   "maiores": [[n, _r(v), q] for n, v, q in h["maiores"][:8]],
                   "totaisPorAmbito": {a: {k: _r(v) for k, v in dados.items()} for a, dados in h["porAmbito"].items()}} for h in hist],
        "contasFixas": [{"nome": c["conta"].get("nome"), "valor": _r(c["conta"].get("valor")), "vence": c["vencimento"],
                         "status": c["status"]} for c in contas],
        "aReceber": [{"pessoa": (e.get("pessoa") or "?").split()[0], "saldo": _r(s["saldo"]),
                      "emprestou": _r(e.get("valor"))} for e, s in zip(emps_abertos, sits)],
        "patrimonio": patrimonio,
        "patrimonioHistorico": [{"mes": h.get("mes"), "ativos": _r(h.get("ativos")), "dividas": _r(h.get("dividas")),
                                 "aReceber": _r(h.get("aReceber")), "liquido": _r(h.get("liquido")),
                                 "contas": {k: _r(v) for k, v in (h.get("contas") or {}).items()}}
                                for h in sorted(d["patrimonioHist"], key=lambda x: x.get("mes", ""))],
        "cartoes": [{"nome": c.get("nome"), "limite": _r(c.get("limite")), "ativo": c.get("ativo", True)} for c in d["cartoes"]],
        "faturas": faturas,
        **({"previsaoMes": previsao} if previsao is not None else {}),
        **({"projecaoMes": projecao} if projecao is not None else {}),
        "notaPatrimonio": "Saldos e contas de patrimônio são informados manualmente pelo usuário.",
        "avisos": [{"titulo": a.get("titulo") or a.get("texto") or "Aviso", "valor": _r(a.get("valor", 0)),
                    "data": a.get("data"), "nivel": a.get("nivel")} for a in avs],
    }


# ---------- avisos do dia (texto para o Telegram) ----------
def avisos_do_dia(uid, hoje=None):
    """Texto curto do que vence/atrasou/entra; '' se não há nada."""
    hoje = hoje or _hoje()
    u = banco.usuario(uid)
    avs = calculo.chamar("avisos", {"contas": _docs(u.collection("contasFixas")), "emprestimos": _docs(u.collection("emprestimos")),
                                     "agenda": _docs(u.collection("agenda")), "cartoes": _cartoes(u.collection("cartoes")),
                                     "lancamentos": _docs(u.collection("lancamentos")),
                                     "categorias": _docs(u.collection("categorias")), "dataHoje": hoje})
    if not avs:
        return ""

    def quando(a):
        dias = a.get("dias", 0)
        if dias < 0:
            return f"atrasado {-dias}d"
        return "hoje" if dias == 0 else "amanhã" if dias == 1 else f"em {dias} dias"
    sinal = {"pagar": "💸", "receber": "💰", "lembrete": "📌", "fatura": "💳", "orcamento": "📊"}
    linhas = [f"{sinal.get(a.get('sentido'), '📌')} {a.get('titulo') or a.get('texto') or 'Aviso'}" + (f" · {calculo.formatar(a.get('valor', 0))}" if a.get("valor") else "") + f" · {quando(a)}"
              for a in avs[:12]]
    pagar = sum(a.get("valor", 0) for a in avs if a.get("sentido") == "pagar" or a.get("tipo") == "fatura")
    receber = sum(a.get("valor", 0) for a in avs if a.get("sentido") == "receber")
    rodape = " · ".join(x for x in ((f"pagar {calculo.formatar(pagar)}" if pagar else ""),
                                    (f"receber {calculo.formatar(receber)}" if receber else "")) if x)
    return "Bom dia, Calebe. Na agenda do dinheiro:\n" + "\n".join(linhas) + (f"\n\nTotal: {rodape}" if rodape else "")


# ---------- pergunta livre ----------
REGRAS = ("Responda em português do Brasil, direto, como um assessor financeiro pessoal do Calebe (dono de negócio). "
          "Use SÓ os dados abaixo (valores em reais); se faltar dado, diga o que falta. Cite números. "
          "Saldos de patrimônio são informados manualmente pelo usuário. "
          "Sem recomendar ativo, banco ou produto financeiro específico. Texto simples para Telegram, sem markdown pesado, "
          "no máximo 12 linhas.")


def responder(uid, pergunta, hoje=None):
    dados = retrato(uid, hoje)
    pergunta = ia.mascarar(pergunta.strip()[:500])
    pedido = f"{REGRAS}\n\nDADOS (JSON):\n{json.dumps(dados, ensure_ascii=False)}\n\nPERGUNTA DO CALEBE: {pergunta}"
    return ia.ia().pedir_texto(pedido, modelo=config.MODELOS["analise"])


# ---------- resumo mensal com painel de lentes ----------
LENTES = {
    "economia": "Lente ECONOMIA: ache os 3 a 5 cortes mais concretos (categoria, descrição repetida, forma de pagamento), "
                "com quanto dá para economizar por mês em cada um. Nada genérico tipo 'gaste menos'.",
    "patrimonio": "Lente PATRIMÔNIO: considere ativos, dívidas, valores a receber, faturas e saldos informados manualmente. "
                  "Com a sobra real dos últimos meses, quanto separar por mês, reserva de emergência (alvo em meses de gasto), "
                  "ritmo para chegar lá e o que cobrar de quem deve. Sem citar produto ou ativo específico.",
    "padroes": "Lente PADRÕES: compare o mês com a média dos anteriores; aponte desvios, gastos que cresceram, "
               "formas de pagamento problemáticas e contas fixas que pesam.",
    "cetico": "Lente CÉTICA: desconfie dos números (lançamentos faltando, receita não registrada, categoria 'outros' grande). "
              "Diga o que NÃO dá para concluir e o que o Calebe precisa registrar melhor.",
}
FORMATO_LENTE = ('Responda SÓ um JSON: {"achados": ["..."], "propostas": [{"acao": "...", "economiaMes": 0, '
                 '"porque": "...", "confianca": 0}], "nota": 0}. economiaMes em reais (0 se não se aplica), '
                 'confianca e nota de 0 a 10 (nota = saúde financeira do mês).')
FORMATO_SINTESE = ('Você é o juiz final. Leia os números e os pareceres das lentes; descarte o que contradiz os números; '
                   'quando as lentes divergem, decida e diga por quê. Responda SÓ um JSON: '
                   '{"titulo": "frase curta sobre o mês", "nota": 0, "veredito": "2-3 frases", '
                   '"destaques": ["..."], "economizar": [{"acao": "...", "economiaMes": 0, "porque": "..."}], '
                   '"patrimonio": [{"acao": "...", "valorMes": 0, "porque": "..."}], "alertas": ["..."], '
                   '"metaProximoMes": {"gastoMax": 0, "guardar": 0, "foco": "..."}}. Valores em reais, no máximo 5 itens por lista.')


def gerar_resumo(uid, mes):
    hoje = _hoje()
    ref_dia = min(hoje, calculo.chamar("somarMeses", mes, 1) + "-01")   # mês fechado: olha até o dia 1 do seguinte
    dados = retrato(uid, ref_dia, meses=6)
    dados["mesAnalisado"] = mes
    base = f"{REGRAS}\n\nMÊS ANALISADO: {mes}\nDADOS (JSON):\n{json.dumps(dados, ensure_ascii=False)}\n\n"
    cliente = ia.ia()

    def lente(nome):
        try:
            return nome, cliente.pedir_json_livre(base + LENTES[nome] + "\n" + FORMATO_LENTE, modelo=config.MODELOS["analise"])
        except Exception as erro:  # noqa: BLE001 - uma lente a menos não derruba o resumo
            log.warning("Lente %s falhou: %s", nome, erro)
            return nome, None

    with ThreadPoolExecutor(max_workers=len(LENTES)) as ex:
        pareceres = {n: p for n, p in ex.map(lente, LENTES) if p}
    if not pareceres:
        raise ia.ErroIA("Nenhuma lente respondeu.")
    final = cliente.pedir_json_livre(base + "PARECERES DAS LENTES (JSON):\n" + json.dumps(pareceres, ensure_ascii=False)
                                     + "\n\n" + FORMATO_SINTESE, modelo=config.MODELOS["sintese"], tempo_limite=420)
    m = next((x for x in dados["meses"] if x["mes"] == mes), dados["meses"][-1])
    anteriores = [x for x in dados["meses"] if x["mes"] < mes and x["gasto"]]
    media = round(sum(x["gasto"] for x in anteriores) / len(anteriores), 2) if anteriores else None
    return {"numeros": {"gasto": m["gasto"], "receita": m["receita"], "sobra": m["sobra"], "taxaPoupanca": m["taxaPoupanca"],
                        "mediaGastoAnteriores": media, "categorias": [{"nome": c, "valor": v} for c, v in m["categorias"][:6]]},
            "parecer": _sem_lista_em_lista(final),
            "lentes": {n: {"nota": p.get("nota"), "achados": [str(a) for a in (p.get("achados") or [])[:4]]} for n, p in pareceres.items()}}


def _sem_lista_em_lista(v, dentro=False):
    """O Firestore não aceita lista dentro de lista; a IA às vezes manda. Vira texto."""
    if isinstance(v, dict):
        return {str(k): _sem_lista_em_lista(x) for k, x in v.items()}
    if isinstance(v, list):
        if dentro:
            return " · ".join(str(x) for x in v)
        return [_sem_lista_em_lista(x, True) for x in v]
    return v


def texto_resumo(mes, r):
    p, n = r["parecer"], r["numeros"]

    def f(v):
        return calculo.formatar(round((v or 0) * 100))
    linhas = [f"📊 Resumo de {mes[5:]}/{mes[:4]} · nota {p.get('nota', '?')}/10", p.get("titulo", ""), "",
              f"Gasto {f(n['gasto'])} · receita {f(n['receita'])} · sobra {f(n['sobra'])}", "", p.get("veredito", "")]
    if p.get("economizar"):
        linhas += ["", "Onde economizar:"] + [f"• {e.get('acao')}" + (f" (~{f(e.get('economiaMes'))}/mês)" if e.get("economiaMes") else "")
                                             for e in p["economizar"][:5]]
    if p.get("patrimonio"):
        linhas += ["", "Patrimônio:"] + [f"• {e.get('acao')}" + (f" ({f(e.get('valorMes'))}/mês)" if e.get("valorMes") else "")
                                         for e in p["patrimonio"][:5]]
    if p.get("alertas"):
        linhas += ["", "Atenção:"] + [f"• {a}" for a in p["alertas"][:4]]
    meta = p.get("metaProximoMes") or {}
    if meta:
        linhas += ["", f"Meta do próximo mês: gastar até {f(meta.get('gastoMax'))}, guardar {f(meta.get('guardar'))}. {meta.get('foco', '')}"]
    return "\n".join(linhas).strip()


@banco.firestore.transactional
def _pegar(tx, ref):
    snap = ref.get(transaction=tx)
    if not snap.exists or snap.get("status") != "pedido":
        return False
    tx.update(ref, {"status": "processando", "atualizadoEm": banco.AGORA})
    return True


_trava = threading.Lock()


def processar_resumo(ref):
    if not _pegar(banco.db().transaction(), ref):
        return None
    uid, mes = ref.parent.parent.id, ref.id
    with _trava:   # um resumo por vez (várias IAs de uma vez já pesam no servidor)
        try:
            r = gerar_resumo(uid, mes)
            ref.update({"status": "pronto", "resultado": r, "atualizadoEm": banco.AGORA})
            txt = texto_resumo(mes, r)
            if ao_resumo_pronto:
                try:
                    ao_resumo_pronto(uid, mes, txt)
                except Exception:  # noqa: BLE001
                    log.exception("Falha ao mandar o resumo pelo canal")
            return txt
        except Exception as erro:  # noqa: BLE001 - o erro vai para o documento; o app mostra e deixa pedir de novo
            log.warning("Resumo %s com erro: %s", ref.path, erro)
            ref.update({"status": "erro", "erro": str(erro)[:300], "atualizadoEm": banco.AGORA})
            return None


def pedir_resumo(uid, mes):
    """Cria (ou refaz) o pedido; o ouvinte processa."""
    banco.usuario(uid).collection("resumos").document(mes).set(
        {"mes": mes, "status": "pedido", "criadoEm": banco.AGORA, "atualizadoEm": banco.AGORA})


def ouvir_resumos():
    ouvintes = []
    for uid in config.UIDS_PERMITIDOS:
        q = banco.usuario(uid).collection("resumos").where(filter=FieldFilter("status", "==", "pedido"))

        def mudou(snaps, mudancas, _):
            for m in mudancas:
                if m.type.name in ("ADDED", "MODIFIED") and (m.document.to_dict() or {}).get("status") == "pedido":
                    threading.Thread(target=processar_resumo, args=(m.document.reference,), daemon=True,
                                     name=f"resumo-{m.document.id}").start()
        ouvintes.append(q.on_snapshot(mudou))
    return ouvintes
