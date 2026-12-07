"""Teste de ponta a ponta do servidor (sem Telegram, sem IA) contra o emulador do Firestore.
Rodar: bash testes/servidor.sh"""
import base64
import datetime as dt
import os
import sys
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ / "servidor"))
os.environ.setdefault("FIREBASE_PROJECT_ID", "demo-financeiro")
os.environ["UIDS_PERMITIDOS"] = "dono"

from nucleo import banco, calculo, processador  # noqa: E402

DONO = "dono"


class Servidor(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import firebase_admin
        from firebase_admin import firestore
        from google.auth.credentials import AnonymousCredentials

        class Cred(firebase_admin.credentials.Base):
            def get_credential(self):
                return AnonymousCredentials()
        firebase_admin.initialize_app(Cred(), {"projectId": "demo-financeiro"})
        banco._db = firestore.client()
        cls.db = banco._db
        cls.u = banco.usuario(DONO)

    def test_1_vincular_e_achar_o_chat(self):
        self.db.collection("codigos").document("123456").set({"uid": DONO, "canal": "telegram", "criadoEm": banco.AGORA})
        self.db.collection("codigos").document("654321").set(
            {"uid": DONO, "canal": "telegram", "criadoEm": dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=30)})
        self.assertIsNone(banco.vincular("telegram", "654321", 77))          # vencido
        self.assertIsNone(banco.vincular("telegram", "abc", 77))
        self.assertEqual(banco.vincular("telegram", "123456", 77, "Calebe"), DONO)
        self.assertIsNone(banco.vincular("telegram", "123456", 88))          # código vale uma vez
        self.assertEqual(banco.uid_do_chat("telegram", 77), DONO)
        self.assertIsNone(banco.uid_do_chat("telegram", 88))
        self.u.collection("vinculos").document("telegram").delete()          # app desvinculou
        self.assertIsNone(banco.uid_do_chat("telegram", 77))
        with self.assertRaises(PermissionError):
            banco.usuario("estranho")

    def test_2_texto_vira_lancamento_uma_vez_so(self):
        ref = banco.criar_entrada(DONO, "telegram", "texto", "almoço 42 no cartão")
        r = processador.processar(ref)
        self.assertEqual((r["valor"], r["categoria"], r["forma"]), (4200, "alimentacao", "cartao"))
        self.assertIsNone(processador.processar(ref))                         # já não está pendente
        d1 = banco.confirmar_entrada(ref)
        d2 = banco.confirmar_entrada(ref)                                     # segundo toque
        self.assertEqual(d1["valor"], 4200)
        self.assertIsNone(d2)
        lancs = self.u.collection("lancamentos").get()
        self.assertEqual([l.id for l in lancs], [ref.id])
        self.assertEqual(ref.get().get("status"), "confirmado")
        self.assertFalse(banco.descartar_entrada(ref))

    def test_3_sem_valor_vira_erro_e_anexo_fica_para_tentar_de_novo(self):
        ref = self.u.collection("entradas").document()
        ref.set({"canal": "app", "tipo": "texto", "texto": "comprei 10 e 20", "anexo": {"mime": "image/jpeg", "bytes": 3},
                 "status": "pendente", "criadoEm": banco.AGORA})
        self.u.collection("anexos").document(ref.id).set({"mime": "image/jpeg", "dados": base64.b64encode(b"abc").decode()})
        import nucleo.interpretar as I
        orig = I.por_ia
        I.por_ia = lambda *a, **k: {"tipo": "despesa", "valor": 0, "categoria": "outros"}   # IA não achou valor
        try:
            self.assertIsNone(processador.processar(ref))
        finally:
            I.por_ia = orig
        self.assertEqual(ref.get().get("status"), "erro")

    def test_4_validacao_do_servidor(self):
        with self.assertRaises(ValueError):
            banco.validar_lancamento({"tipo": "despesa", "valor": 42.5, "data": "2026-12-06"}, {"outros"})
        with self.assertRaises(ValueError):
            banco.validar_lancamento({"tipo": "despesa", "valor": 100, "data": "2026-13-40"}, {"outros"})
        d = banco.validar_lancamento({"tipo": "despesa", "valor": 100, "data": "2026-12-06", "categoria": "inventada",
                                      "forma": "cheque", "lixo": 1}, {"outros"})
        self.assertEqual((d["categoria"], d["forma"], "lixo" in d), ("outros", None, False))

    def test_5_presa_em_processando_volta(self):
        ref = self.u.collection("entradas").document()
        ref.set({"canal": "app", "tipo": "texto", "texto": "uber 20", "status": "processando",
                 "atualizadoEm": dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=1)})
        processador.retomar_presas(DONO)
        self.assertEqual(ref.get().get("status"), "pendente")

    def test_6_resumo_com_datas_do_firestore(self):
        hoje = dt.date.today().isoformat()
        self.u.collection("contasFixas").document("luz").set({"nome": "Luz", "valor": 18640, "diaVencimento": 9,
            "inicio": "2026-01", "criadoEm": banco.AGORA, "pagos": {hoje[:7]: {"valor": 18640, "pagoEm": banco.AGORA}}})
        self.u.collection("emprestimos").document("j").set({"pessoa": "João", "valor": 100000, "data": "2026-08-01",
            "juros": {"tipo": "composto", "taxa": 2, "periodo": "mes"}, "status": "aberto", "criadoEm": banco.AGORA})
        from nucleo import consultas
        txt = consultas.resumo(DONO)                 # antes quebrava: datas do Firestore no JSON
        self.assertIn("<b>Gasto no mês: R$ 42,00</b>", txt)
        self.assertIn("Alimentação", txt)
        self.assertIn("A receber", txt)
        self.assertIn("✓ dia 09 Luz", consultas.contas(DONO))
        self.assertIn("João: R$", consultas.emprestimos(DONO))


if __name__ == "__main__":
    unittest.main(verbosity=2)
