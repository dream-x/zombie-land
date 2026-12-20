#!/usr/bin/env python3
"""Нарезка листов спрайтов (tools/art/*.png, фон — пурпурный #ff00ff) в src/assets/sprites/<имя>.png.
Запуск: python3 tools/sprites-cut.py [--preview путь.png]
Спрайты в листе идут слева направо; размер — длинная сторона в текселях (2 текселя = 1 игровой пиксель)."""
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SHEETS = {
    # лист: [(имя, длинная сторона, поворот по часовой)]
    "hero": [("player", 46, 0), (None, 0, 0), (None, 0, 0), (None, 0, 0)],
    "zombies": [("z-shambler", 40, 0), ("z-runner", 36, 0), ("z-fatty", 68, 0), ("z-spitter", 46, 0)],
    "items": [("p-medkit", 28, 0), ("p-shells", 30, 0), ("p-uziAmmo", 28, 0), ("crate", 32, 0),
              ("grenade", 20, 0), ("deal", 32, 0), ("city-key", 36, 90)],
    # боссы — в игровых пикселях 1:1, тело вписывается в холст 64×64 (src/view/bossSprites.ts)
    "bosses": [("boss-brute", 36, 0), ("boss-crawler", 44, 0), ("boss-truck", 44, 0), ("boss-cyborg", 36, 0)],
    "weapons": [("w-crowbar", 34, 0), ("w-shotgun", 40, 0), ("w-uzi", 26, 0)],
    # герой с оружием в руках: один масштаб на весь лист (см. BY_HEIGHT), тело у всех трёх одного размера
    "hero-armed": [("player-crowbar", 0, 0), ("player-shotgun", 0, 0), ("player-uzi", 0, 0)],
    # ноги героя отдельным слоем под корпусом: стоит и в шаге (второй шаг — зеркалом)
    "hero-legs": [("legs-stand", 0, 0), ("legs-stride", 0, 0)],
}
# листы, где все спрайты уменьшаются одинаково: самый высокий становится такой высоты в текселях
BY_HEIGHT = {"hero-armed": 60, "hero-legs": 24}

def is_bg(p):
    r, g, b = p[:3]
    # фон и кайма — смесь пурпурного с контуром: красный и синий почти равны, зелёного мало
    return r > 80 and b > 80 and abs(r - b) < 60 and g < 0.45 * min(r, b)

def cut(sheet):
    im = Image.open(ROOT / "tools/art" / f"{sheet}.png").convert("RGB")
    w, h = im.size
    px = im.load()
    solid = [[not is_bg(px[x, y]) for x in range(w)] for y in range(h)]
    cols = [any(solid[y][x] for y in range(h)) for x in range(w)]
    runs, start = [], None
    for x in range(w + 1):
        on = x < w and cols[x]
        if on and start is None:
            start = x
        elif not on and start is not None:
            # короткий разрыв внутри спрайта не делит его
            if runs and start - runs[-1][1] < 12:
                runs[-1] = (runs[-1][0], x)
            else:
                runs.append((start, x))
            start = None
    runs = [r for r in runs if r[1] - r[0] > 12]
    out = []
    for (x0, x1) in runs:
        ys = [y for y in range(h) if any(solid[y][x] for x in range(x0, x1))]
        y0, y1 = ys[0], ys[-1] + 1
        crop = im.crop((x0, y0, x1, y1)).convert("RGBA")
        cp = crop.load()
        for y in range(y1 - y0):
            for x in range(x1 - x0):
                if not solid[y0 + y][x0 + x]:
                    cp[x, y] = (0, 0, 0, 0)
        out.append(crop)
    return out

def shrink(im, long_side, rot, k=None):
    if rot:
        im = im.rotate(-rot, expand=True)
    if k is None:
        k = long_side / max(im.size)
    size = (max(1, round(im.width * k)), max(1, round(im.height * k)))
    # усреднение в предумноженной альфе, затем жёсткий край и ограниченная палитра — остаётся пиксель-арт
    pre = im.copy()
    pp = pre.load()
    for y in range(pre.height):
        for x in range(pre.width):
            r, g, b, a = pp[x, y]
            if a == 0:
                pp[x, y] = (0, 0, 0, 0)
    small = pre.resize(size, Image.BOX)
    sp = small.load()
    for y in range(size[1]):
        for x in range(size[0]):
            r, g, b, a = sp[x, y]
            if a < 128:
                sp[x, y] = (0, 0, 0, 0)
            else:
                sp[x, y] = (min(255, r * 255 // a), min(255, g * 255 // a), min(255, b * 255 // a), 255)
    alpha = small.getchannel("A")
    rgb = small.convert("RGB").quantize(32, method=Image.MEDIANCUT, dither=Image.NONE).convert("RGB")
    rgb.putalpha(alpha)
    return rgb

def main():
    dst = ROOT / "src/assets/sprites"
    dst.mkdir(parents=True, exist_ok=True)
    done = []
    for sheet, names in SHEETS.items():
        parts = cut(sheet)
        if len(parts) != len(names):
            sys.exit(f"{sheet}: found {len(parts)} sprites, expected {len(names)}")
        k = BY_HEIGHT[sheet] / max(p.height for p in parts) if sheet in BY_HEIGHT else None
        for part, (name, long_side, rot) in zip(parts, names):
            if not name:
                continue
            small = shrink(part, long_side, rot, k)
            small.save(dst / f"{name}.png")
            done.append((name, small))
            print(f"{name}: {small.width}x{small.height}")
    if "--preview" in sys.argv:
        path = sys.argv[sys.argv.index("--preview") + 1]
        z = 6
        W = sum(s.width for _, s in done) * z + 8 * (len(done) + 1)
        H = max(s.height for _, s in done) * z + 16
        sheet = Image.new("RGB", (W, H), (42, 27, 61))
        x = 8
        for _, s in done:
            big = s.resize((s.width * z, s.height * z), Image.NEAREST)
            sheet.paste(big, (x, 8), big)
            x += big.width + 8
        sheet.save(path)

main()
