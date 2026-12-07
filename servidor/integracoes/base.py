"""Contrato de uma integração de DADOS (traz ou leva lançamentos de/para fora).

Exemplos futuros: Open Finance (extratos e faturas), importar OFX/CSV do banco, Google Sheets, Pierre/Meu Assessor
(se um dia abrirem API), notas fiscais pela SEFAZ.

Para criar uma:
  1. integracoes/<nome>.py com uma classe que herda de Integracao.
  2. Registre em REGISTRO (integracoes/__init__.py).
  3. O app liga/desliga em usuarios/{uid}/integracoes/<nome> ({ativa, opcoes}); segredos ficam no .env do servidor.
Regra de ouro: integração NÃO grava lançamento direto. Ela cria entradas (canal=<nome>) ou propostas,
e o mesmo fluxo de confirmação/deduplicação vale para todas.
"""


class Integracao:
    nome = "base"

    def sincronizar(self, uid, opcoes):
        """Busca novidades da fonte externa e cria entradas. Devolve quantas criou."""
        raise NotImplementedError
