def carregar(nome):
    if nome == "telegram":
        from .telegram import CanalTelegram
        return CanalTelegram()
    raise ValueError(f"Canal desconhecido: {nome}")
