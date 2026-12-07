"""Sobe o servidor do App Financeiro: ouvinte das entradas do app + canais ligados no .env."""
import logging
import threading

from nucleo import banco, config, processador
import canais

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("financeiro")


def main():
    banco.iniciar()
    processador.ouvir_app()
    log.info("Ouvindo entradas do app (%d usuário(s)).", len(config.UIDS_PERMITIDOS))
    ativos = [canais.carregar(n) for n in config.CANAIS]
    for c in ativos:
        processador.ao_interpretar(c.responder)
    for c in ativos[1:]:
        threading.Thread(target=c.iniciar, daemon=True, name=c.nome).start()
    if ativos:
        log.info("Canais: %s", ", ".join(c.nome for c in ativos))
        ativos[0].iniciar()          # o primeiro canal segura o processo (Telegram usa o laço principal)
    else:
        threading.Event().wait()


if __name__ == "__main__":
    main()
