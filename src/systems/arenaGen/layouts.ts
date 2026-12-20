import type { Rng } from '../../core/rng';
import tuning from '../../data/tuning/arena.json';
import type { Arena } from '../types';

const L = tuning.layouts;
const range = (rng: Rng, r: number[]): number => rng.int(r[0], r[1]);
const frac = (rng: Rng, r: number[]): number => r[0] + rng.next() * (r[1] - r[0]);

export type ArchKey = 'pillars' | 'cross' | 'rooms' | 'ring' | 'lanes';

/** Размер арены растёт с уровнем; дрожание — из сида */
export function arenaSize(rng: Rng, level: number): { w: number; h: number } {
  const S = tuning.size;
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  const w = clamp(S.wMin + Math.round((level - 1) * S.wPerLevel) + rng.int(0, S.wJitter), S.wMin, S.wMax);
  const h = clamp(S.hMin + Math.round((level - 1) * S.hPerLevel) + rng.int(0, S.hJitter), S.hMin, S.hMax);
  return { w, h };
}

/** Прямоугольник клеток; внешнюю рамку не трогает */
export function fill(a: Arena, x: number, y: number, w: number, h: number, solid = true): void {
  for (let cy = Math.max(1, y); cy < Math.min(a.h - 1, y + h); cy++)
    for (let cx = Math.max(1, x); cx < Math.min(a.w - 1, x + w); cx++) a.solid[cy * a.w + cx] = solid ? 1 : 0;
}

export function isFreeRect(a: Arena, x: number, y: number, w: number, h: number): boolean {
  if (x < 1 || y < 1 || x + w > a.w - 1 || y + h > a.h - 1) return false;
  for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) if (a.solid[cy * a.w + cx]) return false;
  return true;
}

/** Случайные блоки с зазором ≥ 2 клетки друг от друга и от стен; xMax — правая граница зоны */
function scatter(a: Arena, rng: Rng, count: number, xMax = a.w): { x: number; y: number; w: number; h: number }[] {
  const placed = [];
  for (let tries = count * 12; placed.length < count && tries > 0; tries--) {
    const [bw, bh] = rng.pick(L.pillars.sizes);
    const x = rng.int(3, Math.max(3, xMax - 3 - bw));
    const y = rng.int(3, a.h - 3 - bh);
    if (!isFreeRect(a, x - 2, y - 2, bw + 4, bh + 4)) continue;
    fill(a, x, y, bw, bh);
    placed.push({ x, y, w: bw, h: bh });
  }
  return placed;
}

/** Стена толщиной 1 с проёмами: по одному в каждой из `doors` равных долей */
function wall(a: Arena, rng: Rng, x: number, y: number, len: number, horizontal: boolean, doors: number): void {
  fill(a, x, y, horizontal ? len : 1, horizontal ? 1 : len);
  const part = len / doors;
  for (let d = 0; d < doors; d++) {
    const dw = range(rng, [L.door.min, L.door.max]);
    const from = Math.floor(d * part) + 1;
    const to = Math.floor((d + 1) * part) - dw - 1;
    const p = to > from ? rng.int(from, to) : from;
    fill(a, horizontal ? x + p : x, horizontal ? y : y + p, horizontal ? dw : 1, horizontal ? 1 : dw, false);
  }
}

function pillars(a: Arena, rng: Rng): string {
  const kind = rng.pick(['scatter', 'grid', 'mirror']);
  if (kind === 'grid') {
    const bw = rng.int(1, 2);
    const bh = rng.int(1, 2);
    const stepX = range(rng, L.pillars.gridStepX);
    const stepY = range(rng, L.pillars.gridStepY);
    const stagger = rng.chance(0.5);
    const cols = Math.floor((a.w - 6 - bw) / stepX) + 1;
    const rows = Math.floor((a.h - 6 - bh) / stepY) + 1;
    const x0 = Math.floor((a.w - ((cols - 1) * stepX + bw)) / 2);
    const y0 = Math.floor((a.h - ((rows - 1) * stepY + bh)) / 2);
    for (let r = 0; r < rows; r++) {
      const shift = stagger && r % 2 === 1;
      for (let c = 0; c < cols - (shift ? 1 : 0); c++)
        fill(a, x0 + c * stepX + (shift ? stepX >> 1 : 0), y0 + r * stepY, bw, bh);
    }
    return stagger ? 'grid-stagger' : 'grid';
  }
  const dense = rng.chance(0.5);
  const count = Math.round((a.w * a.h) / (dense ? L.pillars.cellsPerBlockDense : L.pillars.cellsPerBlockSparse));
  if (kind === 'mirror') {
    for (const b of scatter(a, rng, count >> 1, (a.w >> 1) + 2)) fill(a, a.w - b.x - b.w, b.y, b.w, b.h);
  } else scatter(a, rng, count);
  return `${kind}-${dense ? 'dense' : 'sparse'}`;
}

function cross(a: Arena, rng: Rng): string {
  const kind = rng.pick(['plus', 'plaza', 'diag']);
  const cx = a.w >> 1;
  const cy = a.h >> 1;
  const lx = cx - L.cross.marginX;
  const ly = cy - L.cross.marginY;
  if (kind === 'diag') {
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        const g = rng.int(Math.floor(lx * 0.35), Math.floor(lx * 0.55));
        for (let i = 0; i <= lx; i++) {
          if (i >= g && i < g + L.cross.diagGap) continue;
          fill(a, cx + sx * i, cy + sy * Math.round((i * ly) / lx), 1, 2);
        }
      }
    return kind;
  }
  const th = rng.int(1, 2);
  fill(a, cx - lx, cy, 2 * lx + th, th);
  fill(a, cx, cy - ly, th, 2 * ly + th);
  const k = kind === 'plaza' ? range(rng, L.cross.plaza) : 0;
  if (k) fill(a, cx - k, cy - k, 2 * k + th, 2 * k + th, false);
  // проём в каждом луче: g — отступ от центра
  const arms: [number, boolean, number][] = [
    [lx, true, -1],
    [lx, true, 1],
    [ly, false, -1],
    [ly, false, 1],
  ];
  for (const [len, horizontal, dir] of arms) {
    const gw = range(rng, L.cross.gap);
    const gMin = k ? k + 2 : 2;
    const gMax = len - gw - 1;
    if (gMax < gMin) continue;
    const g = rng.int(gMin, gMax);
    const at = dir < 0 ? -g - gw + 1 : th - 1 + g;
    if (horizontal) fill(a, cx + at, cy, gw, th, false);
    else fill(a, cx, cy + at, th, gw, false);
  }
  return `${kind}-${th}`;
}

function rooms(a: Arena, rng: Rng): string {
  const kind = rng.pick(['halves', 'triple', 'quad', 'tee']);
  const ih = a.h - 2;
  const vx = (a.w >> 1) + rng.int(-L.rooms.jitterX, L.rooms.jitterX);
  const hy = a.h >> 1;
  if (kind === 'halves') wall(a, rng, vx, 1, ih, false, 2);
  if (kind === 'triple') {
    wall(a, rng, Math.round(a.w / 3) + rng.int(-1, 1), 1, ih, false, rng.int(1, 2));
    wall(a, rng, Math.round((2 * a.w) / 3) + rng.int(-1, 1), 1, ih, false, rng.int(1, 2));
  }
  if (kind === 'quad') {
    wall(a, rng, vx, 1, hy - 1, false, 1);
    wall(a, rng, vx, hy + 1, a.h - 2 - hy, false, 1);
    wall(a, rng, 1, hy, vx - 1, true, 1);
    wall(a, rng, vx + 1, hy, a.w - 2 - vx, true, 1);
    fill(a, vx, hy, 1, 1);
  }
  if (kind === 'tee') {
    wall(a, rng, vx, 1, ih, false, 2);
    if (rng.chance(0.5)) wall(a, rng, vx + 1, hy, a.w - 2 - vx, true, 1);
    else wall(a, rng, 1, hy, vx - 1, true, 1);
  }
  scatter(a, rng, range(rng, L.rooms.furniture));
  return kind;
}

function ring(a: Arena, rng: Rng): string {
  const kind = rng.pick(['block', 'hollow', 'twin']);
  const R = L.ring;
  if (kind === 'twin') {
    const alley = range(rng, R.twinAlley);
    const bw = Math.floor((a.w - 2 - 2 * R.twinMargin - alley) / 2);
    const bh = Math.round(a.h * frac(rng, R.twinH));
    const y = (a.h - bh) >> 1;
    const skew = rng.int(-1, 1);
    fill(a, 1 + R.twinMargin, y + skew, bw, bh);
    fill(a, 1 + R.twinMargin + bw + alley, y - skew, bw, bh);
    return kind;
  }
  const hollow = kind === 'hollow';
  const bw = Math.round(a.w * frac(rng, hollow ? R.hollowW : R.blockW));
  const bh = Math.round(a.h * frac(rng, hollow ? R.hollowH : R.blockH));
  const x = ((a.w - bw) >> 1) + rng.int(-1, 1);
  const y = (a.h - bh) >> 1;
  fill(a, x, y, bw, bh);
  if (!hollow) {
    if (rng.chance(0.5)) return kind;
    // срезанные углы: бой идёт по овалу
    for (const [px, py] of [
      [x, y],
      [x + bw - 2, y],
      [x, y + bh - 2],
      [x + bw - 2, y + bh - 2],
    ])
      fill(a, px, py, 2, 2, false);
    fill(a, x + 1, y + 1, bw - 2, bh - 2);
    return 'block-cut';
  }
  fill(a, x + 1, y + 1, bw - 2, bh - 2, false);
  const d = R.hollowDoor;
  const four = rng.chance(0.4);
  const sides = four ? [0, 1, 2, 3] : rng.chance(0.5) ? [0, 1] : [2, 3];
  for (const s of sides) {
    if (s < 2) fill(a, s === 0 ? x : x + bw - 1, y + rng.int(1, bh - d - 1), 1, d, false);
    else fill(a, x + rng.int(1, bw - d - 1), s === 2 ? y : y + bh - 1, d, 1, false);
  }
  return four ? 'hollow-4' : 'hollow-2';
}

function lanes(a: Arena, rng: Rng): string {
  const T = L.lanes;
  if (rng.chance(0.5)) {
    const n = a.h >= T.threeBarsFromH ? 3 : 2;
    for (let k = 0; k < n; k++) {
      const x = T.barMargin + rng.int(0, 2);
      const len = a.w - T.barMargin - rng.int(0, 2) - x;
      wall(a, rng, x, Math.round(((k + 1) * (a.h - 1)) / (n + 1)), len, true, rng.int(1, 2));
    }
    return `bars-${n}`;
  }
  const n = Math.max(2, Math.round(a.w / T.cellsPerBaffle) - 1);
  let top = rng.chance(0.5);
  for (let k = 0; k < n; k++, top = !top) {
    const gap = range(rng, T.baffleGap);
    const x = Math.round(((k + 1) * (a.w - 1)) / (n + 1));
    const len = a.h - 2 - gap;
    if (rng.chance(T.baffleDoorChance)) wall(a, rng, x, top ? 1 : 1 + gap, len, false, 1);
    else fill(a, x, top ? 1 : 1 + gap, 1, len);
  }
  return `zigzag-${n}`;
}

/** Раскладка рисует стены внутри рамки и возвращает имя своего варианта (вторая ось разнообразия) */
export const LAYOUTS: Record<ArchKey, (a: Arena, rng: Rng) => string> = { pillars, cross, rooms, ring, lanes };
