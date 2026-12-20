import { CELL } from '../core/config';
import type { CityPlan } from '../systems/cityGen';
import { C } from './sprites';

/**
 * Наполнение города: предметы вместо мелких «кирпичных» блоков, крыши больших домов, вещи вдоль стен и мелочь на полу.
 * Только вид: проходимость берётся из плана как есть, предмет рисуется ровно на твёрдых клетках, а всё на полу — плоское.
 */

type G = CanvasRenderingContext2D;
interface Look {
  floor: string;
  line: string;
  wall: string;
  top: string;
}

const K = C.K;
const RUST = '#8a4a3a';
const OCHRE = '#a8842c';
const WOOD = '#6b4a52';
const WOOD_D = '#4a3140';
const METAL_D = '#5d5873';
const GLASS = '#1a1830';
/** полотно навеса: тусклее бумаги — самый светлый силуэт в кадре остаётся за игроком */
const AWN = '#a8997a';

let seed = 0;
function hash(x: number, y: number, k: number): number {
  let h = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b) ^ Math.imul(k + 1 + seed, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
const R = (g: G, c: string, x: number, y: number, w: number, h: number): void => {
  g.fillStyle = c;
  g.fillRect(x, y, w, h);
};
/** рамка контуром и заливка внутри */
const box = (g: G, c: string, x: number, y: number, w: number, h: number): void => {
  R(g, K, x, y, w, h);
  R(g, c, x + 1, y + 1, w - 2, h - 2);
};
function disc(g: G, c: string, cx: number, cy: number, r: number): void {
  g.fillStyle = c;
  for (let y = -r; y <= r; y++) {
    const half = Math.floor(Math.sqrt(r * r - y * y) + 0.3);
    g.fillRect(cx - half, cy + y, half * 2 + 1, 1);
  }
}
const pick = <T>(list: readonly T[], r: number): T => list[Math.min(list.length - 1, Math.floor(r * list.length))];

// ------------------------------------------------------------------ предметы на месте мелких блоков

function crates(g: G, x: number, y: number, w: number, h: number, r: number): void {
  for (let j = 0; j + 8 <= h; j += 8)
    for (let i = 0; i + 8 <= w; i += 8) {
      const c = pick([WOOD, WOOD_D, WOOD, OCHRE], hash(x + i, y + j, 71) * 0.99 + r * 0.01);
      box(g, c, x + i, y + j, 8, 8);
      R(g, K, x + i + 1, y + j + 3, 6, 1);
      if (hash(x + i, y + j, 72) < 0.3) R(g, C.yellow, x + i + 5, y + j + 5, 2, 2);
    }
}

function barrel(g: G, cx: number, cy: number, c: string): void {
  disc(g, K, cx, cy, 4);
  disc(g, c, cx, cy, 3);
  R(g, K, cx - 1, cy - 1, 2, 2);
}

function car(g: G, x: number, y: number, w: number, h: number, r: number): void {
  const body = pick([RUST, METAL_D, '#6a5a8a', OCHRE], r);
  const hor = w >= h;
  box(g, body, x + 1, y + 2, w - 2, h - 4);
  if (hor) {
    R(g, GLASS, x + 8, y + 4, 4, h - 8);
    R(g, GLASS, x + w - 13, y + 4, 5, h - 8);
    R(g, K, x + 13, y + 3, 1, h - 6);
    for (const wx of [x + 4, x + w - 8]) {
      R(g, K, wx, y + 1, 4, 2);
      R(g, K, wx, y + h - 3, 4, 2);
    }
    R(g, C.paper, x + w - 3, y + 4, 1, 2);
    R(g, C.paper, x + w - 3, y + h - 6, 1, 2);
  } else {
    R(g, GLASS, x + 4, y + 8, w - 8, 4);
    R(g, GLASS, x + 4, y + h - 13, w - 8, 5);
    for (const wy of [y + 4, y + h - 8]) {
      R(g, K, x + 1, wy, 2, 4);
      R(g, K, x + w - 3, wy, 2, 4);
    }
    R(g, C.paper, x + 4, y + 3, 2, 1);
    R(g, C.paper, x + w - 6, y + 3, 2, 1);
  }
}

/** рыночный ларёк: полосатый навес, с торца — товар */
function stall(g: G, x: number, y: number, w: number, h: number, r: number): void {
  const [a, b] = pick(
    [
      [AWN, '#9a2a34'],
      [AWN, OCHRE],
      [AWN, '#74486a'],
      [OCHRE, WOOD_D],
      [AWN, METAL_D],
      ['#9a2a34', WOOD_D],
    ] as const,
    r,
  );
  const hor = w >= h;
  R(g, K, x + 1, y + 1, w - 2, h - 2);
  for (let j = 2; j < h - 2; j++)
    for (let i = 2; i < w - 2; i++) {
      const t = hor ? i : j;
      R(g, Math.floor(t / 4) % 2 === 0 ? a : b, x + i, y + j, 1, 1);
    }
  // складка навеса и тень под кромкой
  g.globalAlpha = 0.25;
  if (hor) R(g, K, x + 2, y + Math.floor(h / 2), w - 4, 1);
  else R(g, K, x + Math.floor(w / 2), y + 2, 1, h - 4);
  g.globalAlpha = 1;
  // прилавок с товаром с одной стороны
  const goods = [C.red, C.yellow, C.paperDark, OCHRE];
  if (hor) {
    const gy = hash(x, y, 73) < 0.5 ? y + h - 5 : y + 2;
    R(g, WOOD_D, x + 2, gy, w - 4, 3);
    for (let i = 3; i < w - 4; i += 3) R(g, pick(goods, hash(x + i, y, 74)), x + i, gy + 1, 2, 1);
  } else {
    const gx = hash(x, y, 73) < 0.5 ? x + w - 5 : x + 2;
    R(g, WOOD_D, gx, y + 2, 3, h - 4);
    for (let j = 3; j < h - 4; j += 3) R(g, pick(goods, hash(x, y + j, 74)), gx + 1, y + j, 1, 2);
  }
}

function tree(g: G, look: Look, cx: number, cy: number, r: number, dead: boolean): void {
  if (dead) {
    R(g, K, cx - 1, cy - r, 2, r * 2);
    R(g, K, cx - r, cy - 1, r * 2, 2);
    for (const [dx, dy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ])
      for (let i = 1; i < r - 1; i++) R(g, WOOD_D, cx + dx * i, cy + dy * i, 1, 1);
    disc(g, WOOD, cx, cy, 2);
    return;
  }
  disc(g, K, cx, cy, r);
  disc(g, look.wall, cx, cy, r - 1);
  disc(g, look.top, cx - Math.floor(r / 3), cy - Math.floor(r / 3), Math.max(1, Math.floor(r / 2)));
  R(g, look.wall, cx - 1, cy - 1, 2, 2);
  for (let i = 0; i < r; i++)
    R(
      g,
      K,
      cx - r + 2 + Math.floor(hash(cx, cy, 80 + i) * (r * 2 - 4)),
      cy - r + 2 + Math.floor(hash(cx, cy, 90 + i) * (r * 2 - 4)),
      1,
      1,
    );
}

function fountain(g: G, cx: number, cy: number): void {
  disc(g, K, cx, cy, 14);
  disc(g, C.metal, cx, cy, 13);
  disc(g, METAL_D, cx, cy, 11);
  disc(g, GLASS, cx, cy, 10);
  disc(g, METAL_D, cx, cy, 3);
  disc(g, C.paperDark, cx, cy, 1);
  for (const [dx, dy] of [
    [-6, -3],
    [5, 4],
    [2, -7],
    [-4, 6],
  ])
    R(g, '#3a3560', cx + dx, cy + dy, 3, 1);
}

function rubble(g: G, look: Look, x: number, y: number, w: number, h: number): void {
  const n = Math.round((w * h) / 22);
  for (let i = 0; i < n; i++) {
    const s = 3 + Math.floor(hash(x + i, y, 81) * 5);
    const px = x + 1 + Math.floor(hash(x, y + i, 82) * (w - s - 2));
    const py = y + 1 + Math.floor(hash(x + i, y + i, 83) * (h - s - 2));
    R(g, K, px - 1, py - 1, s + 2, s + 1);
    R(g, i % 3 === 0 ? look.top : look.wall, px, py, s, s - 1);
    R(g, look.top, px, py, s, 1);
  }
  // арматура
  for (let i = 0; i < Math.max(1, n / 4); i++) {
    const px = x + 3 + Math.floor(hash(x, y, 84 + i) * (w - 8));
    const py = y + 3 + Math.floor(hash(x, y, 88 + i) * (h - 8));
    for (let t = 0; t < 5; t++) R(g, RUST, px + t, py + (t >> 1), 1, 1);
  }
}

function kiosk(g: G, x: number, y: number, w: number, h: number, r: number): void {
  box(g, pick([METAL_D, '#51304e', '#342c5e'], r), x + 1, y + 1, w - 2, h - 2);
  R(g, K, x + 3, y + 3, w - 6, h - 6);
  R(g, pick([C.metal, '#6a5a8a'], r), x + 4, y + 4, w - 8, h - 8);
  // вывеска вдоль нижней кромки
  R(g, C.paper, x + 4, y + h - 8, w - 8, 4);
  R(g, C.red, x + 5, y + h - 7, w - 10, 1);
  R(g, K, x + 5, y + h - 5, Math.floor((w - 10) * 0.6), 1);
  R(g, K, x + Math.floor(w / 2) - 2, y + 7, 4, 4);
}

function transformer(g: G, x: number, y: number, w: number, h: number): void {
  box(g, C.metal, x + 2, y + 2, w - 4, h - 4);
  R(g, METAL_D, x + 3, y + Math.floor(h / 2), w - 6, 1);
  for (let i = 5; i < w - 6; i += 3) R(g, METAL_D, x + i, y + 5, 1, 7);
  // знак «не влезай»
  const cx = x + Math.floor(w / 2);
  const cy = y + Math.floor(h * 0.72);
  for (let i = 0; i < 5; i++) R(g, C.yellow, cx - i, cy - 4 + i, i * 2 + 1, 1);
  R(g, K, cx, cy - 2, 1, 2);
}

function flowerbed(g: G, look: Look, x: number, y: number, w: number, h: number): void {
  box(g, C.metal, x + 2, y + 2, w - 4, h - 4);
  R(g, '#1e2a27', x + 4, y + 4, w - 8, h - 8);
  tree(g, look, x + Math.floor(w / 2), y + Math.floor(h / 2), Math.floor(Math.min(w, h) / 2) - 5, true);
}

function busStop(g: G, x: number, y: number, w: number, h: number): void {
  box(g, METAL_D, x + 1, y + 3, w - 2, h - 12);
  R(g, GLASS, x + 3, y + 5, w - 6, h - 17);
  for (let i = 6; i < w - 4; i += 6) R(g, METAL_D, x + i, y + 5, 1, h - 17);
  // скамья и табличка
  box(g, WOOD, x + 5, y + h - 8, w - 10, 5);
  box(g, C.yellow, x + w - 8, y + 1, 6, 5);
  R(g, K, x + w - 6, y + 3, 2, 1);
}

function tank(g: G, cx: number, cy: number, r: number): void {
  disc(g, K, cx, cy, r);
  disc(g, METAL_D, cx, cy, r - 1);
  disc(g, C.metal, cx, cy, r - 3);
  disc(g, METAL_D, cx, cy, 2);
  R(g, C.yellow, cx - r + 3, cy - 1, 2, 2);
}

function machine(g: G, x: number, y: number, w: number, h: number, r: number): void {
  box(g, METAL_D, x + 1, y + 1, w - 2, h - 2);
  box(g, '#342c5e', x + 3, y + 3, w - 6, h - 6);
  for (let i = 5; i < w - 5; i += 4) R(g, C.metal, x + i, y + 5, 2, h - 10);
  R(g, r < 0.5 ? C.red : C.yellow, x + w - 5, y + 2, 2, 2);
  R(g, C.yellow, x + 2, y + h - 3, 3, 1);
}

function furniture(g: G, x: number, y: number, w: number, h: number, r: number): void {
  if (w === CELL && h === CELL) {
    if (r < 0.34) {
      // шкаф
      box(g, WOOD, x + 1, y + 2, 14, 12);
      R(g, K, x + 8, y + 3, 1, 10);
      R(g, C.paperDark, x + 6, y + 8, 1, 2);
      R(g, C.paperDark, x + 10, y + 8, 1, 2);
    } else if (r < 0.67) {
      // плита
      box(g, C.metal, x + 2, y + 2, 12, 12);
      for (const [dx, dy] of [
        [5, 5],
        [10, 5],
        [5, 10],
        [10, 10],
      ])
        disc(g, K, x + dx, y + dy, 1);
    } else {
      // круглый стол
      disc(g, K, x + 8, y + 8, 6);
      disc(g, WOOD, x + 8, y + 8, 5);
      R(g, C.paper, x + 6, y + 7, 3, 2);
    }
    return;
  }
  if (Math.min(w, h) === CELL && Math.max(w, h) === CELL * 2) {
    const hor = w > h;
    if (r < 0.5) {
      // кровать: подушка и одеяло
      box(g, WOOD_D, x + 1, y + 1, w - 2, h - 2);
      R(g, '#74486a', x + 2, y + 2, w - 4, h - 4);
      if (hor) R(g, C.paper, x + 3, y + 4, 6, h - 8);
      else R(g, C.paper, x + 4, y + 3, w - 8, 6);
    } else {
      // диван
      box(g, '#5a3f7a', x + 1, y + 1, w - 2, h - 2);
      if (hor) {
        R(g, '#43305f', x + 2, y + 2, w - 4, 4);
        R(g, K, x + Math.floor(w / 2), y + 6, 1, h - 8);
      } else {
        R(g, '#43305f', x + 2, y + 2, 4, h - 4);
        R(g, K, x + 6, y + Math.floor(h / 2), w - 8, 1);
      }
    }
    return;
  }
  // большой стол со стульями
  for (let i = 4; i < w - 6; i += 8) {
    box(g, WOOD_D, x + i, y + 1, 5, 5);
    box(g, WOOD_D, x + i, y + h - 6, 5, 5);
  }
  box(g, WOOD, x + 2, y + 5, w - 4, h - 10);
  R(g, C.paper, x + 6, y + 8, 4, 3);
  R(g, C.red, x + w - 10, y + h - 11, 2, 2);
}

/** Мелкий твёрдый прямоугольник → предмет по виду квартала. false — оставить стеной. */
function prop(g: G, kind: string, look: Look, cx: number, cy: number, bw: number, bh: number): boolean {
  const x = cx * CELL;
  const y = cy * CELL;
  const w = bw * CELL;
  const h = bh * CELL;
  const r = hash(cx, cy, 70);
  const lo = Math.min(bw, bh);
  const hi = Math.max(bw, bh);
  const mx = x + w / 2;
  const my = y + h / 2;
  switch (kind) {
    case 'market':
      if (hi === 1) {
        if (r < 0.5) crates(g, x, y, w, h, r);
        else
          for (const [dx, dy] of [
            [5, 5],
            [11, 6],
            [7, 11],
          ])
            barrel(g, x + dx, y + dy, pick([RUST, METAL_D, OCHRE], hash(cx + dx, cy, 75)));
      } else stall(g, x, y, w, h, r);
      return true;
    case 'park':
      if (lo === 2) {
        if (r < 0.3) fountain(g, mx, my);
        else tree(g, look, mx, my, 14, r > 0.9);
      } else if (hi === 2) {
        // два дерева или поваленный ствол
        if (r < 0.6) {
          tree(g, look, x + 8, y + 8, 7, false);
          tree(g, look, x + w - 8, y + h - 8, 7, hash(cx, cy, 76) < 0.2);
        } else {
          const hor = w > h;
          box(g, WOOD, hor ? x + 2 : x + 5, hor ? y + 5 : y + 2, hor ? w - 4 : 6, hor ? 6 : h - 4);
          disc(g, WOOD_D, hor ? x + 4 : x + 8, hor ? y + 8 : y + 4, 2);
        }
      } else if (r < 0.55) tree(g, look, mx, my, 7, false);
      else if (r < 0.7) tree(g, look, mx, my, 7, true);
      else if (r < 0.85) {
        // пень
        disc(g, K, mx, my, 5);
        disc(g, WOOD, mx, my, 4);
        disc(g, WOOD_D, mx, my, 2);
      } else return false; // куст — как раньше
      return true;
    case 'ruins':
      if (hi > 2 && lo === 1) return false; // обломок стены остаётся кирпичом
      if (hi === 2 && lo === 1 && r < 0.3) car(g, x, y, w, h, 0.01);
      else rubble(g, look, x, y, w, h);
      return true;
    case 'street':
      if (lo !== 2 || hi !== 2) return false;
      if (r < 0.3) kiosk(g, x, y, w, h, hash(cx, cy, 77));
      else if (r < 0.5) transformer(g, x, y, w, h);
      else if (r < 0.75) flowerbed(g, look, x, y, w, h);
      else busStop(g, x, y, w, h);
      return true;
    case 'factory':
      if (lo > 1 || hi > 3) return false;
      if (hi === 1) {
        if (r < 0.4) tank(g, mx, my, 7);
        else if (r < 0.7) crates(g, x, y, w, h, r);
        else
          for (const [dx, dy] of [
            [5, 5],
            [11, 6],
            [7, 11],
          ])
            barrel(g, x + dx, y + dy, pick([RUST, C.yellow, METAL_D], hash(cx + dx, cy, 75)));
      } else if (r < 0.55) machine(g, x, y, w, h, r);
      else crates(g, x, y, w, h, r);
      return true;
    case 'blocks':
      if (hi > 3 || (lo === 1 && hi === 3)) return false;
      furniture(g, x, y, w, h, r);
      return true;
    default:
      return false;
  }
}

// ------------------------------------------------------------------ крыши

/** клетка внутри большого дома: плоская крыша вместо кирпича, изредка — люк, труба, антенна, фонарь */
function roof(g: G, kind: string, look: Look, cx: number, cy: number): void {
  const x = cx * CELL;
  const y = cy * CELL;
  R(g, look.line, x, y, CELL, CELL);
  // рубероид: редкие швы
  g.fillStyle = look.floor;
  if (cy % 3 === 0) g.fillRect(x, y, CELL, 1);
  if ((cx + cy * 2) % 5 === 0) g.fillRect(x, y, 1, CELL);
  const r = hash(cx, cy, 60);
  if (r < 0.05) {
    // вытяжка
    box(g, C.metal, x + 4, y + 4, 8, 8);
    R(g, K, x + 6, y + 6, 4, 4);
    R(g, METAL_D, x + 7, y + 6, 1, 4);
  } else if (r < 0.09) {
    // световой фонарь
    box(g, kind === 'factory' ? OCHRE : GLASS, x + 2, y + 5, 12, 6);
    R(g, K, x + 7, y + 6, 1, 4);
  } else if (r < 0.12) {
    // труба
    box(g, RUST, x + 5, y + 5, 6, 6);
    R(g, K, x + 7, y + 7, 2, 2);
  } else if (r < 0.145) {
    // антенна
    R(g, C.metal, x + 8, y + 2, 1, 12);
    R(g, C.metal, x + 4, y + 5, 9, 1);
    R(g, C.metal, x + 6, y + 9, 5, 1);
  } else if (r < 0.17) {
    // люк на крышу
    box(g, look.wall, x + 4, y + 4, 8, 8);
    R(g, C.yellow, x + 10, y + 7, 1, 2);
  } else if (r < 0.21) {
    // лужа на рубероиде
    g.globalAlpha = 0.5;
    disc(g, K, x + 8, y + 8, 4);
    g.globalAlpha = 1;
  }
}

// ------------------------------------------------------------------ вещи вдоль стен (в свободной клетке под стеной)

function alongWall(g: G, kind: string, x: number, y: number, cx: number, cy: number): void {
  const r = hash(cx, cy, 50);
  const v = hash(cx, cy, 51);
  switch (kind) {
    case 'blocks':
      if (r > 0.24) return;
      if (v < 0.3) {
        // батарея
        box(g, C.metal, x + 2, y, 12, 4);
        for (let i = 4; i < 13; i += 2) R(g, METAL_D, x + i, y + 1, 1, 2);
      } else if (v < 0.6) {
        // полка с книгами
        box(g, WOOD, x + 1, y, 14, 5);
        for (let i = 2; i < 14; i += 2)
          R(g, pick([C.red, C.paper, OCHRE, '#74486a', C.paperDark], hash(cx + i, cy, 52)), x + i, y + 1, 1, 3);
      } else if (v < 0.8) {
        // тумба с телевизором
        box(g, WOOD_D, x + 2, y, 12, 6);
        R(g, GLASS, x + 4, y + 1, 8, 3);
        R(g, C.paperDark, x + 5, y + 2, 2, 1);
      } else {
        // коврик у стены
        R(g, '#74486a', x + 2, y + 1, 12, 5);
        R(g, OCHRE, x + 3, y + 2, 10, 1);
        R(g, OCHRE, x + 3, y + 4, 10, 1);
      }
      return;
    case 'factory':
      if (r > 0.3) return;
      if (v < 0.4) {
        // труба вдоль стены с вентилем
        R(g, K, x, y + 1, CELL, 4);
        R(g, C.metal, x, y + 2, CELL, 2);
        if (v < 0.15) {
          R(g, K, x + 6, y, 5, 6);
          R(g, C.red, x + 7, y + 1, 3, 4);
        }
      } else if (v < 0.65) {
        // щиток
        box(g, METAL_D, x + 3, y, 10, 7);
        R(g, C.yellow, x + 5, y + 2, 2, 2);
        R(g, C.red, x + 9, y + 2, 2, 2);
        R(g, K, x + 5, y + 5, 6, 1);
      } else {
        barrel(g, x + 5, y + 5, pick([RUST, C.yellow, METAL_D], hash(cx, cy, 53)));
        if (v > 0.82) barrel(g, x + 12, y + 4, RUST);
      }
      return;
    case 'yard':
      if (r > 0.2) return;
      if (v < 0.35) {
        // скамейка
        box(g, WOOD, x + 1, y + 1, 14, 6);
        R(g, K, x + 2, y + 3, 12, 1);
        R(g, K, x + 2, y + 5, 12, 1);
      } else if (v < 0.65) {
        // мусорные баки
        box(g, C.metal, x + 1, y + 1, 6, 7);
        box(g, METAL_D, x + 8, y + 1, 6, 7);
        R(g, K, x + 2, y + 3, 4, 1);
        R(g, C.paper, x + 12, y + 7, 2, 2);
      } else if (v < 0.85) {
        // велосипед
        disc(g, K, x + 4, y + 5, 3);
        disc(g, K, x + 12, y + 5, 3);
        R(g, C.metal, x + 4, y + 4, 9, 1);
        R(g, RUST, x + 7, y + 2, 3, 2);
      } else {
        // покрышки-клумбы
        for (const dx of [4, 11]) {
          disc(g, K, x + dx, y + 5, 3);
          disc(g, C.red, x + dx, y + 5, 1);
        }
      }
      return;
    case 'market':
      if (r > 0.2) return;
      crates(g, x + (v < 0.5 ? 0 : 8), y, 8, 8, v);
      if (v > 0.7) crates(g, x, y, 8, 8, v);
      return;
    case 'ruins':
      if (r > 0.3) return;
      for (let i = 0; i < 4; i++) {
        const px = x + Math.floor(hash(cx, cy, 54 + i) * 12);
        const s = 2 + Math.floor(hash(cx, cy, 58 + i) * 3);
        R(g, K, px, y + i, s + 1, s);
        R(g, '#4f3d66', px, y + i, s, s - 1);
      }
      return;
    case 'street':
      if (r > 0.16) return;
      if (v < 0.3) {
        // мешки с мусором
        disc(g, K, x + 5, y + 4, 4);
        disc(g, '#241634', x + 5, y + 4, 3);
        disc(g, K, x + 11, y + 5, 3);
        disc(g, '#2e1e40', x + 11, y + 5, 2);
        R(g, C.paperDark, x + 5, y + 1, 1, 1);
      } else if (v < 0.5) {
        // крыльцо
        R(g, K, x + 3, y, 10, 4);
        R(g, C.metal, x + 4, y, 8, 3);
        R(g, METAL_D, x + 4, y + 1, 8, 1);
      } else if (v < 0.7) {
        // водосток и лужа
        R(g, C.metal, x + 7, y, 2, 3);
        g.globalAlpha = 0.5;
        disc(g, K, x + 8, y + 7, 4);
        g.globalAlpha = 1;
      } else if (v < 0.85) {
        // стопка газет
        box(g, C.paper, x + 4, y + 1, 7, 6);
        R(g, C.red, x + 5, y + 2, 5, 1);
        R(g, K, x + 5, y + 4, 4, 1);
      } else {
        // урна
        disc(g, K, x + 8, y + 5, 4);
        disc(g, METAL_D, x + 8, y + 5, 3);
        disc(g, K, x + 8, y + 5, 1);
      }
      return;
  }
}

// ------------------------------------------------------------------ мелочь на полу

function floorBits(g: G, kind: string, look: Look, x: number, y: number, cx: number, cy: number): void {
  const r = hash(cx, cy, 40);
  const a = Math.floor(hash(cx, cy, 41) * 9);
  const b = Math.floor(hash(cx, cy, 42) * 9);
  const stain = (alpha: number, rad: number): void => {
    g.globalAlpha = alpha;
    disc(g, K, x + 4 + a, y + 4 + b, rad);
    g.globalAlpha = 1;
  };
  const crack = (): void => {
    let px = x + a;
    let py = y + b;
    for (let i = 0; i < 9; i++) {
      R(g, K, px, py, 1, 1);
      px += hash(cx + i, cy, 43) < 0.7 ? 1 : 0;
      py += hash(cx, cy + i, 44) < 0.5 ? 1 : 0;
    }
  };
  const litter = (c: string): void => {
    g.globalAlpha = 0.55;
    R(g, c, x + a + 2, y + b + 2, 3, 2);
    R(g, K, x + a + 3, y + b + 2, 1, 1);
    g.globalAlpha = 1;
  };
  const manhole = (): void => {
    disc(g, K, x + 8, y + 8, 6);
    disc(g, METAL_D, x + 8, y + 8, 5);
    disc(g, look.line, x + 8, y + 8, 4);
    R(g, METAL_D, x + 5, y + 8, 7, 1);
    R(g, METAL_D, x + 8, y + 5, 1, 7);
  };
  const grate = (): void => {
    box(g, METAL_D, x + 3, y + 5, 10, 6);
    for (let i = 5; i < 12; i += 2) R(g, K, x + i, y + 6, 1, 4);
  };
  const dots = (cols: readonly string[], n: number, alpha: number): void => {
    g.globalAlpha = alpha;
    for (let i = 0; i < n; i++)
      R(
        g,
        pick(cols, hash(cx + i, cy, 45)),
        x + Math.floor(hash(cx, cy + i, 46) * 15),
        y + Math.floor(hash(cx + i, cy + i, 47) * 15),
        1,
        1,
      );
    g.globalAlpha = 1;
  };
  switch (kind) {
    case 'street':
      if (r < 0.012) manhole();
      else if (r < 0.022) grate();
      else if (r < 0.07) crack();
      else if (r < 0.1) stain(0.35, 4);
      else if (r < 0.15) litter(r < 0.125 ? C.paper : C.paperDark);
      else if (r < 0.16) {
        // следы шин
        g.globalAlpha = 0.4;
        R(g, K, x, y + 4, CELL, 2);
        R(g, K, x, y + 10, CELL, 2);
        g.globalAlpha = 1;
      }
      return;
    case 'blocks':
      if (r < 0.05) litter(C.paper);
      else if (r < 0.09) stain(0.3, 3);
      else if (r < 0.11) {
        // выломанная половица
        R(g, K, x + a, y + 4, 6, 3);
        R(g, WOOD_D, x + a + 5, y + 3, 3, 1);
      } else if (r < 0.13) {
        // опрокинутый стул
        box(g, WOOD, x + 4 + (a >> 1), y + 5, 6, 6);
        R(g, K, x + 6 + (a >> 1), y + 7, 2, 2);
      } else if (r < 0.145) {
        // ботинок и газета
        R(g, K, x + a, y + b + 2, 4, 2);
        R(g, C.paper, x + 9, y + 9, 5, 4);
        R(g, K, x + 10, y + 10, 3, 1);
      }
      return;
    case 'market':
      if (r < 0.1) dots([C.red, C.yellow, OCHRE, C.paperDark], 4, 0.8);
      else if (r < 0.14) {
        // расплющенная коробка
        g.globalAlpha = 0.45;
        R(g, C.paperDark, x + a, y + b, 7, 6);
        R(g, K, x + a + 3, y + b, 1, 6);
        g.globalAlpha = 1;
      } else if (r < 0.17) stain(0.35, 4);
      else if (r < 0.185) barrel(g, x + 8, y + 8, K);
      return;
    case 'factory':
      if (r < 0.03) grate();
      else if (r < 0.09) stain(0.45, 3 + (a % 3));
      else if (r < 0.11) {
        // жёлтая стрелка на полу
        g.globalAlpha = 0.4;
        g.fillStyle = C.yellow;
        const up = a % 2 === 0;
        for (let i = 0; i < 4; i++) g.fillRect(x + 8 - i, up ? y + 3 + i : y + 12 - i, i * 2 + 1, 1);
        g.fillRect(x + 7, up ? y + 7 : y + 4, 3, 5);
        g.globalAlpha = 1;
      } else if (r < 0.13) {
        // болты и гайка
        dots([C.metal, METAL_D], 4, 0.9);
      } else if (r < 0.14) {
        // рельс
        R(g, K, x, y + 6, CELL, 4);
        R(g, C.metal, x, y + 7, CELL, 1);
        R(g, METAL_D, x, y + 8, CELL, 1);
      }
      return;
    case 'yard':
      if (r < 0.012) manhole();
      else if (r < 0.1) dots([OCHRE, RUST, C.paperDark], 5, 0.7);
      else if (r < 0.13) stain(0.3, 4);
      else if (r < 0.15) {
        // мяч или ведёрко
        disc(g, K, x + 4 + a, y + 4 + b, 2);
        disc(g, a % 2 ? C.red : C.yellow, x + 4 + a, y + 4 + b, 1);
      } else if (r < 0.18) crack();
      return;
    case 'ruins':
      if (r < 0.12) crack();
      else if (r < 0.17) {
        // гарь
        g.globalAlpha = 0.5;
        disc(g, K, x + 8, y + 8, 6);
        g.globalAlpha = 1;
        dots([RUST, OCHRE], 3, 0.8);
      } else if (r < 0.2) {
        for (let t = 0; t < 7; t++) R(g, RUST, x + a + t, y + b + (t >> 1), 1, 1);
      } else if (r < 0.23) litter(C.paperDark);
      return;
    case 'park':
      if (r < 0.12) dots([C.red, C.paper, C.yellow], 3, 0.85);
      else if (r < 0.26) dots([OCHRE, RUST], 5, 0.7);
      else if (r < 0.28) {
        // гриб
        R(g, C.paper, x + a + 3, y + b + 4, 1, 2);
        R(g, C.red, x + a + 2, y + b + 3, 3, 1);
      } else if (r < 0.31) {
        // камень
        disc(g, K, x + 4 + a, y + 4 + b, 3);
        disc(g, METAL_D, x + 4 + a, y + 4 + b, 2);
      }
      return;
  }
}

/** классики мелом и ковёр: занимают несколько свободных клеток одного вида */
function bigDecals(g: G, plan: CityPlan, kinds: string[], blocked: (i: number) => boolean): void {
  const { w, h } = plan.arena;
  const freeRect = (cx: number, cy: number, rw: number, rh: number, kind: string): boolean => {
    for (let y = cy; y < cy + rh; y++)
      for (let x = cx; x < cx + rw; x++)
        if (x < 0 || y < 0 || x >= w || y >= h || blocked(y * w + x) || kinds[y * w + x] !== kind) return false;
    return true;
  };
  for (let cy = 1; cy < h - 3; cy++)
    for (let cx = 1; cx < w - 3; cx++) {
      const kind = kinds[cy * w + cx];
      const r = hash(cx, cy, 30);
      const x = cx * CELL;
      const y = cy * CELL;
      if (kind === 'yard' && r < 0.006 && freeRect(cx, cy, 1, 3, kind)) {
        // классики
        g.globalAlpha = 0.4;
        g.strokeStyle = C.paper;
        g.lineWidth = 1;
        for (let i = 0; i < 5; i++) g.strokeRect(x + 3.5, y + 2.5 + i * 9, 9, 9);
        g.globalAlpha = 1;
      } else if (kind === 'blocks' && r < 0.02 && freeRect(cx, cy, 3, 2, kind)) {
        // ковёр
        const c = pick(['#74486a', '#7a3340', '#5a3f7a'], hash(cx, cy, 31));
        g.globalAlpha = 0.85;
        R(g, K, x + 3, y + 3, 42, 26);
        R(g, c, x + 4, y + 4, 40, 24);
        R(g, OCHRE, x + 6, y + 6, 36, 1);
        R(g, OCHRE, x + 6, y + 25, 36, 1);
        R(g, OCHRE, x + 6, y + 6, 1, 20);
        R(g, OCHRE, x + 41, y + 6, 1, 20);
        for (let i = 0; i < 4; i++) R(g, C.paperDark, x + 12 + i * 8, y + 14, 3, 4);
        g.globalAlpha = 1;
      } else if (kind === 'street' && r < 0.004 && freeRect(cx, cy, 3, 1, kind)) {
        // «зебра» поперёк улицы
        g.globalAlpha = 0.3;
        for (let i = 0; i < 6; i++) R(g, C.paper, x + 2 + i * 8, y + 2, 4, 12);
        g.globalAlpha = 1;
      } else if (kind === 'factory' && r < 0.008 && freeRect(cx, cy, 2, 2, kind)) {
        // зона складирования: жёлтые уголки
        g.globalAlpha = 0.5;
        g.fillStyle = C.yellow;
        for (const [dx, dy, sx, sy] of [
          [1, 1, 1, 1],
          [30, 1, -1, 1],
          [1, 30, 1, -1],
          [30, 30, -1, -1],
        ]) {
          g.fillRect(x + dx + (sx < 0 ? -5 : 0), y + dy, 6, 1);
          g.fillRect(x + dx, y + dy + (sy < 0 ? -5 : 0), 1, 6);
        }
        g.globalAlpha = 1;
      }
    }
}

/**
 * Рисует наполнение поверх пола и стен. skip — клетки, которые вид считает полом (дверь, тела под предметами).
 * floor(cx, cy) перерисовывает пол клетки: предмет стоит на полу, а не на кирпиче.
 */
export function drawCityDecor(
  g: G,
  plan: CityPlan,
  kinds: string[],
  looks: (kind: string) => Look,
  skip: Set<number>,
  floor: (cx: number, cy: number) => void,
): void {
  seed = plan.seed * 31 + plan.level;
  const { w, h, solid } = plan.arena;
  const wall = (i: number): boolean => !!solid[i] && !skip.has(i);
  const at = (x: number, y: number): boolean => x < 0 || y < 0 || x >= w || y >= h || wall(y * w + x);

  // клетки, где на полу ничего лишнего: разметка, указатели, предметы, цели
  const keep = new Uint8Array(w * h);
  const mark = (px: number, py: number): void => {
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    for (let y = cy - 1; y <= cy + 1; y++)
      for (let x = cx - 1; x <= cx + 1; x++) if (x >= 0 && y >= 0 && x < w && y < h) keep[y * w + x] = 1;
  };
  for (const s of plan.signs) mark(s.x, s.y);
  for (const q of [...plan.pickups, ...plan.crates, ...plan.deals, ...plan.parts, plan.key, plan.playerStart])
    mark(q.x, q.y);
  for (const p of plan.pois) for (const c of p.cells) keep[c.cy * w + c.cx] = 1;
  for (const m of plan.markings)
    if (m.type === 'hazard')
      for (let y = m.cy; y < m.cy + m.h; y++)
        for (let x = m.cx; x < m.cx + m.w; x++) if (x >= 0 && y >= 0 && x < w && y < h) keep[y * w + x] = 1;
  for (const c of plan.bossDoor.cells) mark((c.cx + 0.5) * CELL, (c.cy + 0.5) * CELL);

  // пол: мелочь и вещи вдоль стен
  for (let cy = 0; cy < h; cy++)
    for (let cx = 0; cx < w; cx++) {
      const i = cy * w + cx;
      const kind = kinds[i];
      if (wall(i) || keep[i] || kind === 'hall') continue;
      const x = cx * CELL;
      const y = cy * CELL;
      if (cy > 0 && wall(i - w) && kinds[i - w] !== 'park') alongWall(g, kind, x, y, cx, cy);
      else floorBits(g, kind, looks(kind), x, y, cx, cy);
    }
  bigDecals(g, plan, kinds, (i) => wall(i) || !!keep[i]);

  // твёрдое: мелкие прямоугольники — предметы, нутро больших домов — крыши
  const seen = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!wall(i) || seen[i]) continue;
    const kind = kinds[i];
    const cells: number[] = [];
    const stack = [i];
    seen[i] = 1;
    let x0 = w;
    let x1 = -1;
    let y0 = h;
    let y1 = -1;
    while (stack.length) {
      const c = stack.pop()!;
      cells.push(c);
      const x = c % w;
      const y = Math.floor(c / w);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (wall(j) && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    if (kind === 'hall') continue;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const look = looks(kind);
    if (cells.length === bw * bh && cells.length <= 6 && cells.every((c) => kinds[c] === kind)) {
      // пол под предметом рисуем заранее во временный слой: если предмет не подошёл, стена остаётся как была
      const snap = g.getImageData(x0 * CELL, y0 * CELL, bw * CELL, bh * CELL);
      for (const c of cells) floor(c % w, Math.floor(c / w));
      if (!prop(g, kind, look, x0, y0, bw, bh)) g.putImageData(snap, x0 * CELL, y0 * CELL);
      continue;
    }
    if (kind === 'park') continue;
    for (const c of cells) {
      const x = c % w;
      const y = Math.floor(c / w);
      let inside = true;
      for (let dy = -1; dy <= 1 && inside; dy++)
        for (let dx = -1; dx <= 1; dx++) if (!at(x + dx, y + dy)) inside = false;
      if (inside) roof(g, kinds[c], looks(kinds[c]), x, y);
    }
  }
}
