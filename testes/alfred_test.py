"""Teste do financeiro DENTRO do Alfred (nucleo/financeiro.py do alfred-bot) contra o emulador do Firestore.
Sem Telegram e sem IA: o texto "almoço 42 no cartão" é lido pelo leitor local (financas.js).
Rodar: bash testes/alfred.sh"""
import os
import sys
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
ALFRED = Path(os.environ.get("ALFRED_BOT", RAIZ.parent / "MARCA PESSOAL" / "alfred-bot"))
os.environ["FIREBASE_PROJECT_ID"] = "demo-financeiro"
os.environ["UIDS_PERMITIDOS"] = "dono"
os.environ["FIN_CREDENCIAL"] = ""                 # emulador: credencial anônima (abaixo)
os.environ["ALFRED_FINANCEIRO"] = str(RAIZ)
_tmp = tempfile.mkdtemp()
os.environ["ALFRED_DADOS"] = _tmp
os.environ["ALFRED_LOGS"] = _tmp
sys.path.insert(0, str(ALFRED))

import firebase_admin  # noqa: E402
from google.auth.credentials import AnonymousCredentials  # noqa: E402


class _Anonima(firebase_admin.credentials.Base):
    def get_credential(self):
        return AnonymousCredentials()


firebase_admin.credentials.ApplicationDefault = _Anonima   # o banco do financeiro cai aqui sem FIN_CREDENCIAL

from nucleo import financeiro  # noqa: E402  (o nucleo do Alfred)

CHAT = 4242


class Alfred(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        financeiro.CREDENCIAL.parent.mkdir(parents=True, exist_ok=True)
        financeiro.CREDENCIAL.write_text("{}")     # só para o ligar() achar a "chave"
        assert financeiro.ligar(), "não ligou"
        cls.b = financeiro.fin.banco
        cls.b.db().collection("codigos").document("123456").set(
            {"uid": "dono", "canal": "telegram", "criadoEm": cls.b.AGORA})
        cls.b.usuario("dono").set({"nome": "Calebe", "orcamentoMensal": 0})

    def test_0_filtro_de_mensagens(self):
        sim = ["almoço 42 no cartão", "gastei 30 no uber", "paguei 120 de luz", "mercado 150,90",
               "recebi 2000 do cliente", "comprei um tênis por 300 reais", "R$ 18 de café"]
        nao = ["me lembra às 15h de ligar pro João", "quanto custa um iPhone 16?", "treino 2 hoje",
               "o vídeo 3 ficou bom", "bom dia Alfred", "reunião 14:30 com a equipe",
               "escreve um roteiro com 3 ganchos sobre disciplina e foco no trabalho"]
        for t in sim:
            self.assertTrue(financeiro.parece_lancamento(t), t)
        for t in nao:
            self.assertFalse(financeiro.parece_lancamento(t), t)
        self.assertEqual(financeiro.consulta_pedida("quanto eu já gastei esse mês?"), "resumo")
        self.assertEqual(financeiro.consulta_pedida("quais contas faltam?"), "contas")
        self.assertEqual(financeiro.consulta_pedida("quem me deve?"), "emprestimos")
        self.assertIsNone(financeiro.consulta_pedida("bom dia"))

    def test_1_sem_vinculo_pede_codigo(self):
        texto, teclado = financeiro.lancar(CHAT, "texto", "almoço 42 no cartão")
        self.assertIsNone(teclado)
        self.assertIn("/vincular", texto)

    def test_2_vincular(self):
        self.assertIn("inválido", financeiro.vincular(CHAT, "999999"))
        self.assertIn("Pronto", financeiro.vincular(CHAT, "123456", "Calebe"))
        self.assertIn("já está ligado", financeiro.vincular(CHAT, "123456"))

    def test_3_lancar_trocar_categoria_e_confirmar(self):
        texto, teclado = financeiro.lancar(CHAT, "texto", "almoço 42 no cartão")
        self.assertIn("R$ 42,00", texto)
        dados = [b["callback_data"] for linha in teclado for b in linha]
        ok = next(d for d in dados if d.startswith("fin:ok:"))
        entrada = ok.split(":")[2]
        novo, tec, conv = financeiro.botao(CHAT, f"fin:cat:{entrada}:lazer")
        self.assertIn("Lazer", novo)
        self.assertIsNone(conv)
        novo, tec, _ = financeiro.botao(CHAT, ok)
        self.assertIn("Lançado", novo)
        self.assertIsNone(tec)
        lanc = self.b.usuario("dono").collection("lancamentos").document(entrada).get().to_dict()
        self.assertEqual((lanc["valor"], lanc["categoria"], lanc["origem"]), (4200, "lazer", "telegram_texto"))
        self.assertIn("já estava", financeiro.botao(CHAT, ok)[0])        # dois toques: um lançamento só

    def test_4_era_conversa_devolve_o_texto(self):
        _, teclado = financeiro.lancar(CHAT, "texto", "gastei 10 reais de chiclete")
        conv = next(b["callback_data"] for linha in teclado for b in linha if b["callback_data"].startswith("fin:conv:"))
        _, _, texto = financeiro.botao(CHAT, conv)
        self.assertEqual(texto, "gastei 10 reais de chiclete")

    def test_5_consultas(self):
        self.assertIn("R$ 42,00", financeiro.consultar(CHAT, "resumo"))
        self.assertIn("Nenhuma conta", financeiro.consultar(CHAT, "contas"))
        self.assertIn("Ninguém", financeiro.consultar(CHAT, "emprestimos"))
        self.assertNotIn("<b>", financeiro.consultar(CHAT, "resumo"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
