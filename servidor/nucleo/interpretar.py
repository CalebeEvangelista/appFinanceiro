"""Texto / áudio transcrito / foto ou PDF de nota -> proposta de lançamento.

1º a regra rápida de www/financas.js (interpretarTexto): a MESMA que o app usa offline. Sem IA, sem custo.
2º se não deu (sem valor, vários valores, categoria desconhecida, foto/PDF): pergunta à IA e pede JSON.
Saída: {tipo, valor (centavos), descricao, categoria, data, forma, confianca, loja?, itens?}
"""
import datetime as dt

from . import calculo, config
from .ia import ia


def _pedido(categorias, hoje, contexto):
    ids = ", ".join(c["id"] for c in categorias)
    return (
        "Você extrai UM lançamento financeiro pessoal (Brasil, reais). Responda SÓ com um JSON, sem texto fora dele:\n"
        '{"tipo":"despesa|receita","valor_reais":123.45,"descricao":"curta","categoria":"id","data":"AAAA-MM-DD",'
        '"forma":"pix|cartao|debito|dinheiro|boleto|null","confianca":0.0-1.0,"loja":"nome ou null",'
        '"itens":[{"descricao":"...","valor_reais":1.23}]}\n'
        f"Categorias possíveis (id): {ids}. Hoje é {hoje}. Se a data não aparecer, use hoje. "
        "valor_reais é número em reais com ponto decimal (R$ 42,50 -> 42.5). "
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
    if arquivo:
        contexto = "Leia a nota fiscal / cupom anexado." + (f' O usuário escreveu junto: "{texto}"' if texto else "")
    else:
        contexto = f'Mensagem do usuário: "{texto}"'
    r = ia().pedir_json(_pedido(categorias, hoje, contexto), modelo=config.MODELOS["visao" if arquivo else "texto"],
                        arquivo=arquivo)
    r["valor"] = _centavos(r.pop("valor_reais", 0))
    for item in r.get("itens") or []:
        item["valor"] = _centavos(item.pop("valor_reais", 0))
    if r.get("categoria") not in {c["id"] for c in categorias}:
        r["categoria"] = "outros"
    return r


def interpretar(categorias, texto=None, arquivo=None, hoje=None):
    hoje = hoje or dt.date.today().isoformat()
    if arquivo:
        return por_ia(categorias, texto=texto, arquivo=arquivo, hoje=hoje)
    r = calculo.chamar("interpretarTexto", texto or "", categorias, hoje)
    if r and r["confianca"] >= 0.9:
        return r
    try:
        return por_ia(categorias, texto=texto, hoje=hoje)
    except Exception:
        if r:
            return r          # sem IA, fica com a regra (categoria 'outros'); o usuário troca no confirmar
        raise
