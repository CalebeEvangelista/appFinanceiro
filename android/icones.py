"""Gera os ícones do app em www/icons: "R$" amarelo canarinho sobre navy.
Uso: python "H:/Meu Drive/APP FINANCEIRO/android/icones.py"
"""
import os
from PIL import Image, ImageDraw, ImageFont

NAVY = (0x0B, 0x1F, 0x3A, 255)
AMARELO = (0xFF, 0xD4, 0x00, 255)
FONTES = ["C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/segoeuib.ttf"]
SAIDA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "www", "icons")


def fonte(tam):
    for f in FONTES:
        if os.path.exists(f):
            return ImageFont.truetype(f, tam)
    return ImageFont.load_default(tam)


def desenhar(lado, ocupacao):
    """ocupacao: fração da largura que o texto pode ocupar (menor = mais margem)."""
    im = Image.new("RGBA", (lado, lado), NAVY)
    d = ImageDraw.Draw(im)
    alvo = lado * ocupacao
    tam = int(lado * 0.6)
    while True:
        f = fonte(tam)
        x0, y0, x1, y1 = d.textbbox((0, 0), "R$", font=f)
        if max(x1 - x0, y1 - y0) <= alvo or tam < 8:
            break
        tam -= 2
    # centraliza pela caixa real dos glifos
    x = (lado - (x1 - x0)) / 2 - x0
    y = (lado - (y1 - y0)) / 2 - y0
    d.text((x, y), "R$", font=f, fill=AMARELO)
    return im


os.makedirs(SAIDA, exist_ok=True)
grande = desenhar(1024, 0.70)
grande.save(os.path.join(SAIDA, "icon-1024.png"))
for px in (512, 192):
    desenhar(px, 0.70).save(os.path.join(SAIDA, f"icon-{px}.png"))
# maskable: a área segura é o círculo central de 80%; o texto fica dentro de ~52%
desenhar(512, 0.52).save(os.path.join(SAIDA, "icon-maskable-512.png"))
print("ícones gerados em", os.path.abspath(SAIDA))
