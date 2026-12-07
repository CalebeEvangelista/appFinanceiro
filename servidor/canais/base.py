"""Contrato de um canal de conversa (Telegram hoje; WhatsApp, e-mail, etc. depois).

Para criar um canal novo:
  1. Crie canais/<nome>.py com uma classe que herda de Canal e implementa iniciar() e responder().
  2. Registre em canais/__init__.py (CANAIS) e ligue no .env (CANAIS=telegram,<nome>).
O canal só precisa: identificar o usuário (banco.uid_do_chat), criar a entrada (banco.criar_entrada)
e chamar processador.processar(). Interpretação, cálculo e gravação são comuns a todos.
"""


class Canal:
    nome = "base"

    def iniciar(self):
        """Começa a receber mensagens (bloqueante ou em thread, conforme o canal)."""
        raise NotImplementedError

    def responder(self, uid, entrada_ref, resultado):
        """Avisa o usuário do resultado de uma entrada que veio por este canal."""
        raise NotImplementedError
