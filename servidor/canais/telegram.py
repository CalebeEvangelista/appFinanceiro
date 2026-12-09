"""Canal Telegram: texto, áudio e foto/PDF de nota viram lançamento; comandos de consulta.

/vincular 123456  liga este chat à sua conta (o código sai no app, em Ajustes > Telegram)
/resumo           gasto do mês, orçamento e próximas contas
/contas           contas fixas do mês
/emprestimos      quanto cada pessoa te deve hoje
Qualquer outra mensagem (texto, áudio, foto ou PDF de nota) = novo lançamento, com botões para confirmar.

Sem Firebase Storage: o arquivo é baixado do Telegram para uma pasta temporária, lido e apagado.
Só chats em TELEGRAM_PERMITIDOS são atendidos (inclusive o /vincular).
"""
import asyncio
import html
import logging
import tempfile
import time
from pathlib import Path

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.constants import ParseMode
from telegram.ext import (Application, CallbackQueryHandler, CommandHandler, ContextTypes, MessageHandler, filters)

from nucleo import banco, calculo, config, consultas, processador
from .base import Canal

log = logging.getLogger("financeiro")
TENTATIVAS_VINCULO = 5          # por chat, por hora
_tentativas = {}


def _e(s):
    return html.escape(str(s or ""))


class CanalTelegram(Canal):
    nome = "telegram"

    def __init__(self):
        if not config.TELEGRAM_TOKEN:
            raise RuntimeError("Falta TELEGRAM_TOKEN no .env")
        # concurrent_updates: uma nota demorando não segura as outras mensagens
        self.app = Application.builder().token(config.TELEGRAM_TOKEN).concurrent_updates(True).build()
        a = self.app
        a.add_handler(CommandHandler(["start", "ajuda"], self.ajuda))
        a.add_handler(CommandHandler("vincular", self.vincular))
        a.add_handler(CommandHandler("resumo", self.resumo))
        a.add_handler(CommandHandler("contas", self.contas))
        a.add_handler(CommandHandler("emprestimos", self.emprestimos))
        a.add_handler(CallbackQueryHandler(self.botao))
        a.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, self.mensagem))
        a.add_handler(MessageHandler(filters.VOICE | filters.AUDIO, self.mensagem))
        a.add_handler(MessageHandler(filters.PHOTO | filters.Document.IMAGE | filters.Document.PDF, self.mensagem))

    def iniciar(self):
        self.app.run_polling(allowed_updates=Update.ALL_TYPES)

    def responder(self, uid, entrada_ref, resultado):
        pass  # no Telegram a resposta sai na própria conversa (ver mensagem())

    # ---------- quem é ----------
    @staticmethod
    def _chat_permitido(update):
        return update.effective_chat and update.effective_chat.id in config.TELEGRAM_PERMITIDOS

    async def _uid(self, update):
        if not self._chat_permitido(update):
            return None
        return await asyncio.to_thread(banco.uid_do_chat, "telegram", update.effective_chat.id)

    async def _barrar(self, update):
        msg = update.effective_message
        if not self._chat_permitido(update):
            if not config.TELEGRAM_PERMITIDOS:
                await msg.reply_text(f"Bot ainda fechado. Coloque {update.effective_chat.id} em TELEGRAM_PERMITIDOS no .env do servidor.")
            return
        await msg.reply_text("Ainda não sei de quem é este chat. No app: Ajustes > Telegram > Gerar código, e mande aqui: /vincular 123456")

    # ---------- textos ----------
    @staticmethod
    def _cartao(r, cats):
        nomes = {c["id"]: c.get("nome", c["id"]) for c in cats}
        tipo = {"receita": "Receita", "transferencia": "↔ Transferência"}.get(r.get("tipo"), "Gasto")
        categoria = nomes.get(r.get("categoria"), r.get("categoria"))
        detalhe = r.get("subtipo") if r.get("tipo") == "transferencia" else categoria
        linhas = [f"{tipo}: <b>{_e(calculo.formatar(r['valor']))}</b>",
                  f"{_e(r.get('descricao') or '-')}" + (f" · {_e(detalhe)}" if detalhe else ""),
                  _e(r.get("data")) + (f" · {_e(r['forma'])}" if r.get("forma") else "")]
        if r.get("ambito"):
            linhas.append("Âmbito: " + ("Empresa" if r["ambito"] == "empresa" else "Pessoal"))
        return "\n".join(linhas)

    @staticmethod
    def _botoes(entrada_id, cats, categoria_atual):
        chips = ([InlineKeyboardButton(("• " if c["id"] == categoria_atual else "") + c.get("nome", c["id"]),
                                       callback_data=f"cat:{entrada_id}:{c['id']}") for c in cats[:6]]
                 if categoria_atual is not None else [])
        acoes = [InlineKeyboardButton("✓ Confirmar", callback_data=f"ok:{entrada_id}"),
                 InlineKeyboardButton("Descartar", callback_data=f"nao:{entrada_id}")]
        return InlineKeyboardMarkup(([chips[:3], chips[3:6]] if chips else []) + [acoes])

    # ---------- comandos ----------
    async def ajuda(self, update, ctx):
        await update.message.reply_text(__doc__.split("\n\n")[1])

    async def vincular(self, update: Update, ctx: ContextTypes.DEFAULT_TYPE):
        if not self._chat_permitido(update):
            return await self._barrar(update)
        chat = update.effective_chat.id
        agora = time.time()
        recentes = [t for t in _tentativas.get(chat, []) if agora - t < 3600]
        if len(recentes) >= TENTATIVAS_VINCULO:
            return await update.message.reply_text("Muitas tentativas. Espere uma hora e gere um código novo no app.")
        _tentativas[chat] = recentes + [agora]
        if await self._uid(update):
            return await update.message.reply_text("Este chat já está vinculado.")
        codigo = (ctx.args or [""])[0]
        uid = await asyncio.to_thread(banco.vincular, "telegram", codigo, chat, update.effective_user.full_name)
        await update.message.reply_text("Pronto, chat vinculado. Pode mandar seus gastos." if uid
                                        else "Código inválido ou vencido. Gere outro no app.")

    async def _consulta(self, update, funcao):
        uid = await self._uid(update)
        if not uid:
            return await self._barrar(update)
        await update.message.reply_text(await asyncio.to_thread(funcao, uid), parse_mode=ParseMode.HTML)

    async def resumo(self, update, ctx):
        await self._consulta(update, consultas.resumo)

    async def contas(self, update, ctx):
        await self._consulta(update, consultas.contas)

    async def emprestimos(self, update, ctx):
        await self._consulta(update, consultas.emprestimos)

    # ---------- lançamentos ----------
    async def mensagem(self, update: Update, ctx: ContextTypes.DEFAULT_TYPE):
        uid = await self._uid(update)
        if not uid:
            return await self._barrar(update)
        msg = update.effective_message
        doc = msg.document
        if msg.voice or msg.audio:
            tipo, anexo, ext, mime = "audio", (msg.voice or msg.audio), ".ogg", "audio/ogg"
        elif msg.photo:
            tipo, anexo, ext, mime = "foto", msg.photo[-1], ".jpg", "image/jpeg"
        elif doc:
            pdf = doc.mime_type == "application/pdf"
            tipo, anexo = "foto", doc
            ext, mime = (".pdf", "application/pdf") if pdf else (Path(doc.file_name or "x.jpg").suffix or ".jpg", doc.mime_type)
        else:
            tipo, anexo, ext, mime = "texto", None, None, None
        texto = msg.caption if anexo else msg.text
        aviso = await msg.reply_text({"audio": "Ouvindo...", "foto": "Lendo a nota...", "texto": "Anotando..."}[tipo])
        ref = await asyncio.to_thread(banco.criar_entrada, uid, "telegram", tipo, texto,
                                      {"chatId": msg.chat_id, "mensagemId": msg.message_id})
        with tempfile.TemporaryDirectory() as tmp:
            arquivo = None
            if anexo:
                local = Path(tmp) / f"nota{ext}"
                await (await anexo.get_file()).download_to_drive(local)
                arquivo = (local, mime)
            r = await asyncio.to_thread(processador.processar, ref, arquivo)
        if not r:
            erro = (await asyncio.to_thread(ref.get)).to_dict().get("erro") or "Não consegui ler isso."
            return await aviso.edit_text(erro)
        cats = await asyncio.to_thread(banco.categorias, uid)
        await aviso.edit_text(self._cartao(r, cats), parse_mode=ParseMode.HTML,
                              reply_markup=self._botoes(ref.id, cats, r.get("categoria")))

    async def botao(self, update: Update, ctx):
        q = update.callback_query
        uid = await self._uid(update)
        if not uid:
            return await q.answer("Chat não vinculado.", show_alert=True)
        await q.answer()
        partes = q.data.split(":")
        acao, entrada_id = partes[0], partes[1]
        ref = banco.usuario(uid).collection("entradas").document(entrada_id)
        cats = await asyncio.to_thread(banco.categorias, uid)
        if acao == "nao":
            ok = await asyncio.to_thread(banco.descartar_entrada, ref)
            return await q.edit_message_text("Descartado." if ok else "Já resolvido antes.")
        if acao == "cat":
            e = (await asyncio.to_thread(ref.get)).to_dict() or {}
            if e.get("status") != "interpretado":
                return await q.edit_message_reply_markup(None)
            r = {**e["interpretacao"], "categoria": partes[2]}
            await asyncio.to_thread(ref.update, {"interpretacao.categoria": partes[2]})
            return await q.edit_message_text(self._cartao(r, cats), parse_mode=ParseMode.HTML,
                                             reply_markup=self._botoes(entrada_id, cats, partes[2]))
        try:
            dados = await asyncio.to_thread(banco.confirmar_entrada, ref)
        except ValueError as erro:
            return await q.edit_message_text(f"Não lancei: {_e(erro)}. Corrija pelo app.", parse_mode=ParseMode.HTML)
        if not dados:
            return await q.edit_message_reply_markup(None)   # dois toques: o segundo não faz nada
        await q.edit_message_text(self._cartao(dados, cats) + "\n✓ Lançado", parse_mode=ParseMode.HTML)
