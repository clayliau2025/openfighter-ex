"""Draws the bubble, fire wheel and rope sheets of the throw library (4x2 cells, 64 px pixel art enlarged 4x)."""
import math
import random
from pathlib import Path
from PIL import Image

OUT = Path(__file__).resolve().parents[2] / 'src/render/throwFx'
N, SCALE = 64, 4
C = 31.5


def save(cells, name):
    sheet = Image.new('RGBA', (N * 4, N * 2))
    for i, im in enumerate(cells):
        sheet.paste(im, (i % 4 * N, i // 4 * N))
    OUT.mkdir(parents=True, exist_ok=True)
    sheet.resize((N * 4 * SCALE, N * 2 * SCALE), Image.NEAREST).save(OUT / name, optimize=True)


def fire_wheel(k):
    """Ring of flame tongues that trail behind a clockwise roll; the middle stays open for the fighters."""
    im = Image.new('RGBA', (N, N))
    px = im.load()
    for y in range(N):
        for x in range(N):
            dx, dy = x - C, y - C
            r, a = math.hypot(dx, dy), math.atan2(dy, dx)
            # tongues lean backwards: the further out, the later the angle
            s = a - k / 8 * math.tau / 7 * 1 + (r - 24) * 0.075
            saw = (s * 7 / math.tau) % 1
            flick = 1.3 * math.sin(5 * a + k * math.tau / 8 * 2)
            inner = 23.5 + 0.6 * math.sin(9 * a - k * math.tau / 8)
            outer = 25.5 + 6.5 * (1 - saw) ** 1.6 + flick * 0.6
            if not inner <= r <= outer:
                if inner - 2.5 < r < inner and (x + y + k) % 3 == 0:
                    px[x, y] = (255, 140, 40, 120)
                continue
            h = (r - inner) / max(1.0, outer - inner)
            color = ((255, 255, 225) if h < 0.22 else (255, 226, 90) if h < 0.45 else (255, 152, 32) if h < 0.7
                     else (232, 66, 24) if h < 0.9 else (130, 22, 30))
            px[x, y] = (*color, 255)
    for i in range(6):
        a = i / 6 * math.tau + 0.5 + k * 0.13
        r = 29 + (i * 5 + k) % 4 * 0.8
        x, y = int(C + r * math.cos(a)), int(C + r * math.sin(a))
        if 0 <= x < N - 1 and 0 <= y < N - 1:
            px[x, y] = (255, 236, 130, 255)
            px[x + 1, y] = (255, 160, 40, 230)
    return im


ROPE = [(92, 58, 28), (168, 116, 58), (222, 176, 104), (250, 222, 160)]


def strand(shift):
    im = Image.new('RGBA', (N, N))
    px = im.load()
    for x in range(N):
        for y in range(30, 34):
            twist = (x + (y - 30) + shift) % 4
            px[x, y] = (*(ROPE[0] if y in (30, 33) and twist == 0 else ROPE[1 + (twist > 1) + (twist == 2 and y == 31)]), 255)
        for y in (29, 34):
            px[x, y] = (*ROPE[0], 255)
    return im


def coil(k):
    """Three loops around a body; only the front half is drawn, plus the knot."""
    im = Image.new('RGBA', (N, N))
    px = im.load()
    for loop, cy in enumerate((21, 31, 41)):
        rx = 21 - abs(loop - 1) * 2
        for step in range(400):
            a = step / 400 * math.pi
            x = C - rx * math.cos(a)
            y = cy + 6 * math.sin(a) + 1.2 * math.sin(k / 6 * math.tau + loop)
            twist = int(step / 9 + k * 2) % 4
            for d in range(-2, 3):
                col = ROPE[0] if abs(d) == 2 else ROPE[1 + (twist > 1) + (twist == 2 and d == -1)]
                px[int(x), int(y) + d] = (*col, 255)
    for dx in range(-4, 5):
        for dy in range(-4, 5):
            r = math.hypot(dx, dy)
            if r <= 4.2:
                px[int(C) + dx, 37 + dy] = (*(ROPE[0] if r > 3.3 else ROPE[3] if dx + dy < -2 else ROPE[2]), 255)
    for i in range(9):
        px[int(C) - 3 - i // 2, 41 + i] = (*ROPE[2], 255)
        px[int(C) - 2 - i // 2, 41 + i] = (*ROPE[0], 255)
        px[int(C) + 4 + i // 3, 41 + i] = (*ROPE[1], 255)
        px[int(C) + 5 + i // 3, 41 + i] = (*ROPE[0], 255)
    return im


RIM = [(255, 255, 255), (125, 240, 255), (120, 170, 255), (190, 130, 255), (255, 130, 220), (255, 200, 235)]
BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]


def star(px, x, y, r, color):
    for d in range(-r, r + 1):
        fade = 255 if abs(d) < r else 150
        for a, b in ((x + d, y), (x, y + d)):
            if 0 <= a < N and 0 <= b < N:
                px[a, b] = (*((255, 255, 255) if abs(d) <= r // 2 else color), fade)


def bubble(k):
    im = Image.new('RGBA', (N, N))
    px = im.load()
    ph = k / 6 * math.tau
    for y in range(N):
        for x in range(N):
            dx, dy = x - 31.5, y - 31.5
            a = math.atan2(dy, dx)
            edge = 28 + 0.9 * math.sin(2 * a + ph) + 0.7 * math.sin(3 * a - ph)
            r = math.hypot(dx, dy) / edge
            if r > 1:
                continue
            band = RIM[int((a / math.tau * 6 + k + 1.2 * math.sin(r * 5 + a)) % 6)]
            dither = (BAYER[y % 4][x % 4] + 0.5) / 16
            if r > 0.955:
                px[x, y] = (70, 60, 150, 255)
            elif r > 0.89:
                px[x, y] = (*band, 255)
            elif r > 0.70 and (r - 0.70) / 0.19 > dither:
                px[x, y] = (*band, 150)
            elif r > 0.45 and (r - 0.45) / 0.6 > dither:
                px[x, y] = (175, 215, 255, 70)
            else:
                px[x, y] = (190, 225, 255, 26)
            # glossy window top left, soft bounce light bottom right
            if 0.60 < r < 0.80 and -2.75 < a < -1.95:
                px[x, y] = (255, 255, 255, 245)
            elif 0.62 < r < 0.74 and -1.80 < a < -1.62:
                px[x, y] = (255, 255, 255, 230)
            elif 0.74 < r < 0.82 and 0.45 < a < 1.15:
                px[x, y] = (255, 215, 245, 200)
    for i in range(3):
        a = ph / 3 + i * math.tau / 3 + 0.6
        if (k + i * 2) % 6 < 4:
            star(px, int(31.5 + 22 * math.cos(a)), int(31.5 + 22 * math.sin(a)), 2 + (k + i) % 2, RIM[1 + i * 2 % 5])
    return im


def pop(k):
    im = Image.new('RGBA', (N, N))
    px = im.load()
    rnd = random.Random(11)
    r0 = 27 + 3 * k
    for i in range(22):
        a = i / 22 * math.tau + rnd.uniform(-0.08, 0.08)
        length = rnd.randint(4, 8) - 3 * k
        color = RIM[i % 6]
        for d in range(max(2, length)):
            r = r0 - 3 + d * (1 if i % 2 else -1)
            x, y = int(31.5 + r * math.cos(a)), int(31.5 + r * math.sin(a))
            for ox in (0, 1):
                if 0 <= x + ox < N and 0 <= y < N:
                    px[x + ox, y] = (*color, 255 - 90 * k)
        if i % 3 == 0:
            rr = r0 * rnd.uniform(0.45, 0.8)
            star(px, int(31.5 + rr * math.cos(a)), int(31.5 + rr * math.sin(a)), 3 - k, color)
    return im


save([bubble(k) for k in range(6)] + [pop(0), pop(1)], 'bubble.png')
save([fire_wheel(k) for k in range(8)], 'fire-wheel.png')
save([strand(0), strand(2)] + [coil(k) for k in range(6)], 'rope.png')
