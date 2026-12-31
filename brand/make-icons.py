"""Makes every EA Meet icon from the M (three bars, 7 wide with gaps of 6.5, 32 high, the middle one 21).

    python3 brand/make-icons.py        (needs Pillow)

Bars sit on whole pixels at every size, so the small ones in the taskbar and browser tab stay sharp.
"""
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
WIN, WEB = os.path.join(ROOT, 'desktop/src-tauri/icons/'), os.path.join(ROOT, 'web/public/icons/')
CORAL, WHITE, INK = (217, 89, 76, 255), (255, 255, 255, 255), (43, 47, 54, 255)
UP = 8


def icon(size, share=0.9, bg=None, fill=CORAL, dot=False):
    bar = max(1, round(size * share * 7 / 34))
    gap = max(1, round((size * share - 3 * bar) / 2))
    wide = 3 * bar + 2 * gap
    high = min(size, round(wide * 32 / 34))
    x, y = (size - wide) // 2, (size - high) // 2
    im = Image.new('RGBA', (size * UP, size * UP), bg or (*fill[:3], 0))
    d = ImageDraw.Draw(im)
    for i, h in enumerate((high, round(high * 21 / 32), high)):
        left = x + i * (bar + gap)
        d.rounded_rectangle([left * UP, y * UP, (left + bar) * UP - 1, (y + h) * UP - 1], radius=bar * UP / 7, fill=fill)
    if dot:  # unread messages
        s = size * UP
        for r, c in ((0.235, WHITE), (0.185, INK)):
            d.ellipse([(0.765 - r) * s, (0.235 - r) * s, (0.765 + r) * s, (0.235 + r) * s], fill=c)
    return im.resize((size, size), Image.LANCZOS)


for name, size in {'32x32': 32, '64x64': 64, '128x128': 128, '128x128@2x': 256, 'icon': 512, 'StoreLogo': 50,
                   **{f'Square{n}x{n}Logo': n for n in (30, 44, 71, 89, 107, 142, 150, 284, 310)}}.items():
    icon(size).save(f'{WIN}{name}.png', optimize=True)
icon(64, 0.95).save(WIN + 'tray.png', optimize=True)
icon(64, 0.95, dot=True).save(WIN + 'tray-unread.png', optimize=True)
sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
all_sizes = [icon(n, 0.94 if n < 48 else 0.9) for n in sizes]
all_sizes[-1].save(WIN + 'icon.ico', sizes=[(n, n) for n in sizes], append_images=all_sizes[:-1])
icon(1024).save(WIN + 'icon.icns', append_images=[icon(n) for n in (32, 64, 128, 256, 512)])

icon(192).save(WEB + 'icon-192.png', optimize=True)
icon(512).save(WEB + 'icon-512.png', optimize=True)
icon(512, 0.44, WHITE).convert('RGB').save(WEB + 'icon-maskable-512.png', optimize=True)  # phones cut a circle out of it
icon(180, 0.54, WHITE).convert('RGB').save(WEB + 'apple-touch-icon.png', optimize=True)
icon(96, 0.75, fill=WHITE).save(WEB + 'badge-96.png', optimize=True)  # Android's status bar: white only
icon(1024).save(os.path.join(ROOT, 'brand/app-icon.png'), optimize=True)
