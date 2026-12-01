# -*- coding: utf-8 -*-
"""Generate Synhale-branded NSIS installer bitmaps (PIL pipeline).

Outputs (24-bit BMP, NSIS/MUI requirements):
  build/installerSidebar.bmp    164 x 314  welcome/finish left brand panel
  build/uninstallerSidebar.bmp  164 x 314  same art, uninstaller
  build/installerHeader.bmp      150 x 57   inner pages top banner

Design: Synhale dark canvas (#0a0b0d) + sky accent (#0ea5e9) from
src/ui/theme/tokens.ts. No version text — bitmaps are version-agnostic
so they never need regeneration per release.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
CANVAS = (10, 11, 13)       # tokens canvasBg #0a0b0d
CANVAS_RAISED = (18, 20, 26) # #12141a
SKY = (14, 165, 233)        # accent sky-500 #0ea5e9
SKY_DEEP = (3, 105, 161)    # sky-700 #0369a1
TEXT = (248, 250, 252)      # textPrimary #f8fafc
TEXT_DIM = (148, 163, 184)  # textSecondary #94a3b8

FONT_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
FONT_REG = r"C:\Windows\Fonts\segoeui.ttf"


def font(path, size):
    return ImageFont.truetype(path, size)


def vertical_gradient(size, top, bottom):
    w, h = size
    img = Image.new("RGB", size)
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(top[0] + (bottom[0] - top[0]) * t)
        g = int(top[1] + (bottom[1] - top[1]) * t)
        b = int(top[2] + (bottom[2] - top[2]) * t)
        for x in range(w):
            px[x, y] = (r, g, b)
    return img


def paste_logo(img, cx, cy, size):
    logo = Image.open(ROOT / "public" / "icons" / "synhale-256.png").convert("RGBA")
    logo = logo.resize((size, size), Image.LANCZOS)
    # composite onto solid background so the BMP has no alpha
    img.paste(logo, (cx - size // 2, cy - size // 2), logo)


def draw_centered(draw, cx, y, text, fnt, fill):
    bbox = draw.textbbox((0, 0), text, font=fnt)
    draw.text((cx - (bbox[2] - bbox[0]) // 2 - bbox[0], y), text, font=fnt, fill=fill)


def make_sidebar():
    W, H = 164, 314
    img = vertical_gradient((W, H), CANVAS, (9, 16, 23))
    d = ImageDraw.Draw(img)

    # faint accent glow at the bottom edge
    for i in range(28):
        alpha = int(255 * (1 - i / 28) * 0.35)
        y = H - 1 - i
        d.line([(0, y), (W, y)], fill=(SKY_DEEP[0], SKY_DEEP[1], max(SKY_DEEP[2], alpha)))

    # brand mark
    paste_logo(img, W // 2, 88, 76)

    # name + tagline
    draw_centered(d, W // 2, 142, "Synhale", font(FONT_BOLD, 26), TEXT)
    draw_centered(d, W // 2, 176, "a semi-modular", font(FONT_REG, 11), TEXT_DIM)
    draw_centered(d, W // 2, 192, "breath synthesizer", font(FONT_REG, 11), TEXT_DIM)

    # accent underline
    d.line([(W // 2 - 22, 214), (W // 2 + 22, 214)], fill=SKY, width=2)

    img.save(ROOT / "build" / "installerSidebar.bmp", "BMP")
    img.save(ROOT / "build" / "uninstallerSidebar.bmp", "BMP")


def make_header():
    W, H = 150, 57
    img = Image.new("RGB", (W, H), CANVAS_RAISED)
    d = ImageDraw.Draw(img)
    # sky accent strip along the bottom edge of the banner
    d.rectangle([(0, H - 3), (W, H)], fill=SKY)
    # small brand mark, right side
    paste_logo(img, W - 26, H // 2 - 1, 32)
    img.save(ROOT / "build" / "installerHeader.bmp", "BMP")


if __name__ == "__main__":
    make_sidebar()
    make_header()
    print("ok")
