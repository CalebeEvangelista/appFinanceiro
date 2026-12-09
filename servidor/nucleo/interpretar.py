"""Texto / áudio transcrito / foto ou PDF de nota -> proposta de lançamento.

1º a regra rápida de www/financas.js (interpretarTexto): a MESMA que o app usa offline. Sem IA, sem custo.
2º se não deu (sem valor, vários valores, categoria desconhecida, foto/PDF): pergunta à IA e pede JSON.
Saída: {tipo, valor (centavos), descricao, categoria, data, forma, confianca, loja?, itens?}
"""
import datetime as dt
import re

from . import calculo, config
from .ia import ia, mascarar


def _pedido(categorias, hoje, contexto):
    ids = ", ".join(c["id"] for c in categorias)
    return (
        "Você interpreta UMA movimentação financeira (Brasil, reais). Responda SÓ com um JSON, sem texto fora dele:\n"
        '{"tipo":"despesa|receita|transferencia","valor_reais":123.45,"descricao":"curta","categoria":"id","data":"AAAA-MM-DD",'
        '"forma":"pix|cartao|debito|dinheiro|boleto|null","ambito":"pessoal|empresa",'
        '"de":"id da conta ou null","para":"id da conta ou null",'
        '"subtipo":"reserva|investimento|fatura|emprestimo|entre_contas|outro|null",'
        '"cartaoId":"id do cartão ou null","confianca":0.0-1.0,"loja":"nome ou null",'
        '"itens":[{"descricao":"...","valor_reais":1.23}]}\n'
        f"Categorias possíveis (id): {ids}. Hoje é {hoje}. Se a data não aparecer ou não existir no calendário, use hoje. "
        "valor_reais é número em reais com ponto decimal (R$ 42,50 -> 42.5). "
        "Classifique como transferencia frases como 'guardei 500 na reserva', 'paguei a fatura do nubank' ou 'transferi pra conta da empresa'. "
        "Transferência não é despesa nem receita. Quando houver indicação, classifique o âmbito como empresa ou pessoal; se não houver, use pessoal. "
        "Não invente ids de contas, cartões ou categorias; use null se não forem conhecidos. "
        "Numa nota fiscal: valor = TOTAL PAGO (não subtotal), data = data da compra, descricao = nome da loja. "
        "Ignore CPF, endereço e número de cartão: não copie para a resposta. "
        "Se não houver valor legível, use valor_reais 0 e confianca 0.\n\n" + contexto
    )


def _centavos(reais):
    try:
        return max(0, round(float(reais) * 100))
    except (TypeError, ValueError):
        return 0


def por_ia(categorias, texto=None, arquivo=None, hoje=None):
    hoje = hoje or dt.date.today().isoformat()
    try:
        dt.date.fromisoformat(hoje)
    except (TypeError, ValueError):
        hoje = dt.date.today().isoformat()
    if arquivo:
        contexto = "Leia a nota fiscal / cupom anexado." + (f' O usuário escreveu junto: "{mascarar(texto)}"' if texto else "")
    else:
        contexto = f'Mensagem do usuário: "{mascarar(texto)}"'
    r = ia().pedir_json(_pedido(categorias, hoje, contexto), modelo=config.MODELOS["visao" if arquivo else "texto"],
                        arquivo=arquivo)
    tipo = str(r.get("tipo") or "").lower()
    if tipo in {"transferência", "transferencia", "transf"}:
        tipo = "transferencia"
    if tipo not in {"despesa", "receita", "transferencia"}:
        tipo = "despesa"
    r["tipo"] = tipo
    r["ambito"] = "empresa" if r.get("ambito") == "empresa" else "pessoal"
    if not _data_valida(r.get("data")):
        r["data"] = hoje
    r["valor"] = _centavos(r.pop("valor_reais", 0))
    for item in r.get("itens") or []:
        item["valor"] = _centavos(item.pop("valor_reais", 0))
    if r.get("categoria") not in {c["id"] for c in categorias}:
        r["categoria"] = "outros"
    if r["tipo"] == "transferencia":
        r["subtipo"] = r.get("subtipo") if r.get("subtipo") in {"reserva", "investimento", "fatura", "emprestimo", "entre_contas", "outro"} else "outro"
        r.pop("categoria", None)
        r["forma"] = None
    for campo in ("de", "para", "cartaoId"):
        if not isinstance(r.get(campo), str) or not r[campo].strip():
            r.pop(campo, None)
    return r


def interpretar(categorias, texto=None, arquivo=None, hoje=None):
    hoje = hoje or dt.date.today().isoformat()
    if not _data_valida(hoje):
        hoje = dt.date.today().isoformat()
    if arquivo:
        return por_ia(categorias, texto=texto, arquivo=arquivo, hoje=hoje)
    r = calculo.chamar("interpretarTexto", texto or "", categorias, hoje)
    pistas_contrato = re.search(r"\b(transferi|transferência|transferencia|guardei|reserva|fatura|empresa|pessoal)\b", texto or "", re.I)
    if r and r["confianca"] >= 0.9 and not pistas_contrato:
        return r
    try:
        return por_ia(categorias, texto=texto, hoje=hoje)
    except Exception:
        if r and not pistas_contrato:
            return r          # sem IA, fica com a regra (categoria 'outros'); o usuário troca no confirmar
        raise


def _data_valida(valor):
    try:
        return isinstance(valor, str) and dt.date.fromisoformat(valor).isoformat() == valor
    except ValueError:
        return False
