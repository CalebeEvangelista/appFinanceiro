"""Testes unitários locais do servidor; não usam Firestore nem rede."""
import sys
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import json
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ / "servidor"))

from nucleo import analise, banco, interpretar  # noqa: E402
from nucleo.ia import ClaudeCLI, mascarar  # noqa: E402


class Mascaramento(unittest.TestCase):
    def test_identificadores_e_contatos(self):
        texto = ("CPF 123.456.789-09 e 12345678909; CNPJ 12.345.678/0001-95 e 12345678000195; "
                 "cartão 4111 1111 1111 1111; email calebe@example.com; telefone (85) 99999-1234; CEP 60000-000")
        resultado = mascarar(texto)
        for marcador in ("[cpf]", "[cnpj]", "[cartao]", "[email]", "[telefone]", "[cep]"):
            self.assertIn(marcador, resultado)
        self.assertNotIn("123.456.789-09", resultado)
        self.assertNotIn("4111 1111 1111 1111", resultado)

    def test_preserva_dinheiro_datas_e_texto_normal(self):
        texto = "Paguei R$ 1.234,56 em 2026-12-08 e mais R$ 12345678901."
        self.assertEqual(mascarar(texto), texto)

    def test_toda_entrada_do_claude_cli_e_mascarada(self):
        observado = []

        def executar(_cmd, **kwargs):
            observado.append(kwargs["input"])
            if "--output-format" in _cmd:
                return SimpleNamespace(stdout=json.dumps({"result": '{"ok":true}'}), stderr="")
            return SimpleNamespace(stdout=json.dumps({"result": "pronto"}), stderr="")

        with patch("nucleo.ia.shutil.which", return_value="claude"), patch("nucleo.ia.subprocess.run", side_effect=executar):
            cliente = ClaudeCLI()
            cliente.pedir_json("CPF 123.456.789-09")
            cliente.pedir_texto("email teste@example.com")
        self.assertIn("[cpf]", observado[0])
        self.assertIn("[email]", observado[1])
        self.assertNotIn("123.456.789-09", observado[0])


class DadosDoServidor(unittest.TestCase):
    def test_datas_reais_na_interpretacao(self):
        self.assertTrue(interpretar._data_valida("2024-02-29"))
        self.assertFalse(interpretar._data_valida("2026-02-29"))
        self.assertFalse(interpretar._data_valida("2026-13-01"))

    def test_validacao_aceita_transferencia_com_ambito(self):
        d = banco.validar_lancamento({"tipo": "transferencia", "valor": 50000, "data": "2026-12-08",
                                      "ambito": "empresa", "subtipo": "reserva", "de": "conta-a",
                                      "para": "conta-b", "campoEstranho": True}, {"outros"})
        self.assertEqual((d["tipo"], d["ambito"], d["subtipo"], d["de"], d["para"]),
                         ("transferencia", "empresa", "reserva", "conta-a", "conta-b"))
        self.assertNotIn("campoEstranho", d)

    def test_validacao_recusa_data_inexistente(self):
        with self.assertRaises(ValueError):
            banco.validar_lancamento({"tipo": "despesa", "valor": 100, "data": "2026-02-31"}, {"outros"})

    def test_somas_ignoram_transferencias_e_separam_ambito(self):
        lanc = [
            {"data": "2026-12-01", "tipo": "despesa", "valor": 1000, "ambito": "pessoal", "categoria": "casa"},
            {"data": "2026-12-02", "tipo": "receita", "valor": 5000, "ambito": "empresa", "categoria": "renda"},
            {"data": "2026-12-03", "tipo": "transferencia", "valor": 9000, "ambito": "pessoal", "categoria": "outros"},
        ]
        r = analise.numeros_do_mes(lanc, "2026-12", {})
        self.assertEqual((r["gasto"], r["receita"], r["lancamentos"]), (1000, 5000, 2))
        self.assertEqual(r["porAmbito"]["pessoal"]["gasto"], 1000)
        self.assertEqual(r["porAmbito"]["empresa"]["receita"], 5000)


if __name__ == "__main__":
    unittest.main(verbosity=2)
