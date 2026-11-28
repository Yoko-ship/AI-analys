"""Reusable monitor plate and green-lit brand ending for UZStock promos."""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SCREEN = (20, 565, 1040, 584)
PHONE = (418, 620, 244, 464)


def font(size):
    for path in [ROOT / 'frontend/src/assets/landing/Manrope.ttf', ROOT / 'marketing/assets/Manrope.ttf',
                 Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')]:
        if path.exists():
            value = ImageFont.truetype(str(path), size)
            if path.name == 'Manrope.ttf':
                value.set_variation_by_axes([600])
            return value
    raise RuntimeError('Install the project brand font')


def icon(canvas, size, xy):
    path = ROOT / 'frontend/public/apple-touch-icon.png'
    if path.exists():
        with Image.open(path) as source:
            source = source.convert('RGBA').resize((size, size), Image.Resampling.LANCZOS)
            canvas.paste(source, xy, source)


def centered(draw, text, y, size, color='#eef7ef'):
    face = font(size)
    draw.text(((1080 - draw.textlength(text, font=face)) / 2, y), text, font=face, fill=color)


def _glow(center_y=970):
    y, x = np.ogrid[:1920, :1080]
    glow = np.exp(-((x - 540) / 300) ** 2 - ((y - center_y) / 400) ** 2)
    pixels = np.zeros((1920, 1080, 3), dtype=np.float32)
    for channel, strength in enumerate((15, 70, 32)):
        pixels[:, :, channel] = 2 + strength * glow
    return Image.fromarray(np.clip(pixels, 0, 255).astype('uint8'))


def _hook(draw, text):
    words, lines, current = text.split(), [], ''
    face = font(40)
    for word in words:
        trial = (current + ' ' + word).strip()
        if current and draw.textlength(trial, font=face) > 900:
            lines.append(current); current = word
        else:
            current = trial
    lines.append(current)
    for index, line in enumerate(lines[:3]):
        width = draw.textlength(line, font=face)
        y = 302 + index * 62
        draw.rounded_rectangle(((1080 - width) / 2 - 20, y - 8, (1080 + width) / 2 + 20, y + 53),
                               radius=12, fill='#030705')
        draw.text(((1080 - width) / 2, y), line, font=face, fill='#f1f8f2')


def stage(headline, mode):
    if mode == 'outro':
        canvas = _glow()
    else:
        with Image.open(Path(__file__).parent / 'assets/monitor-stage.jpg') as plate:
            canvas = plate.convert('RGB')
        if mode in {'brand', 'phone'}:
            x, y, width, height = SCREEN
            canvas.paste(_glow(855).crop((x, y, x + width, y + height)), (x, y))
    draw = ImageDraw.Draw(canvas)
    if mode == 'outro':
        draw.ellipse((370, 550, 710, 890), outline='#2d6947', width=2)
        icon(canvas, 220, (430, 610))
        centered(draw, 'uzstock.uz', 958, 100)
        centered(draw, 'Фондовый рынок Узбекистана', 1100, 32, '#a9bcb0')
        draw.rounded_rectangle((220, 1210, 860, 1284), radius=37, fill='#16452c', outline='#34754e', width=2)
        centered(draw, 'Котировки · Отчётность · Новости', 1229, 27, '#c6ead3')
        return canvas
    _hook(draw, headline)
    if mode == 'brand':
        icon(canvas, 132, (320, 755))
        draw.text((485, 775), 'UZStock', font=font(74), fill='#effaf2')
        draw.text((364, 950), 'Рынок становится понятнее', font=font(28), fill='#a7c9b3')
    elif mode == 'phone':
        draw.rounded_rectangle((405, 598, 675, 1109), radius=30, fill='#060908', outline='#598575', width=3)
        draw.rounded_rectangle((499, 605, 581, 613), radius=4, fill='#111e17')
    return canvas


def scene_mode(scene, index, count):
    if index == count - 1:
        return 'outro'
    if index == 0:
        return 'brand'
    return scene.get('visual', 'screen')
