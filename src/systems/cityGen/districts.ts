import type { Rng } from '../../core/rng';
import tuning from '../../data/tuning/city.json';
import { LAYOUTS, fill, isFreeRect, type ArchKey } from '../arenaGen/layouts';
import { createArena } from '../collision';
import type { Arena } from '../types';
import { shuffle, type Rect, type Street } from './streets';

export type DistrictKind = 'blocks' | 'ruins' | 'factory' | 'yard' | 'market' | 'park';
/** кварталы со зданиями, куда можно спрятать ключ, и открытые */
export const INDOOR: DistrictKind[] = ['blocks', 'ruins', 'factory'];
export const OUTDOOR: DistrictKind[] = ['yard', 'market', 'park'];

/** Что кварталы сообщают наверх: переулки, открытые здания (вместе со стенами), число сплошных домов */
export interface Build {
  level: number;
  alleys: Street[];
  houses: Rect[];
  solidHouses: number;
}

const D = tuning.districts;
const range = (rng: Rng, r: number[]): number => rng.int(r[0], r[1]);

/** Раскладка арены-архетипа в прямоугольник города; frame — вместе с рамкой-стенами; transpose — для вертикальных зданий */
function stamp(a: Arena, rng: Rng, r: Rect, kind: ArchKey, frame: boolean, transpose = false): void {
  const sw = transpose ? r.h : r.w;
  const sh = transpose ? r.w : r.h;
  const sub = createArena(sw, sh);
  LAYOUTS[kind](sub, rng);
  const m = frame ? 0 : 1;
  for (let y = m; y < r.h - m; y++)
    for (let x = m; x < r.w - m; x++)
      a.solid[(r.y + y) * a.w + r.x + x] = transpose ? sub.solid[x * sw + y] : sub.solid[y * sw + x];
}

/** Проём в стене здания (0 верх, 1 низ, 2 лево, 3 право); depth — стена плюс расчистка за ней */
function doorway(a: Arena, rng: Rng, r: Rect, side: number, width: number, depth: number): void {
  const len = side < 2 ? r.w : r.h;
  const p = rng.int(1, Math.max(1, len - 1 - width));
  if (side === 0) fill(a, r.x + p, r.y, width, depth, false);
  else if (side === 1) fill(a, r.x + p, r.y + r.h - depth, width, depth, false);
  else if (side === 2) fill(a, r.x, r.y + p, depth, width, false);
  else fill(a, r.x + r.w - depth, r.y + p, depth, width, false);
}

/** Режет участок переулками на дома */
function lots(rng: Rng, r: Rect, b: Build, out: Rect[]): Rect[] {
  const H = D.house;
  const maxW = range(rng, H.maxW);
  const maxH = range(rng, H.maxH);
  const aw = range(rng, D.alley);
  const cutX = r.w > maxW && r.w >= 2 * H.min + aw;
  const cutY = r.h > maxH && r.h >= 2 * H.min + aw;
  if (!cutX && !cutY) {
    out.push(r);
    return out;
  }
  if (cutX && (!cutY || r.w / maxW >= r.h / maxH)) {
    const p = rng.int(H.min, r.w - H.min - aw);
    b.alleys.push({ x: r.x + p, y: r.y, w: aw, h: r.h, rank: 2, horizontal: false });
    lots(rng, { ...r, w: p }, b, out);
    lots(rng, { ...r, x: r.x + p + aw, w: r.w - p - aw }, b, out);
  } else {
    const p = rng.int(H.min, r.h - H.min - aw);
    b.alleys.push({ x: r.x, y: r.y + p, w: r.w, h: aw, rank: 2, horizontal: true });
    lots(rng, { ...r, h: p }, b, out);
    lots(rng, { ...r, y: r.y + p + aw, h: r.h - p - aw }, b, out);
  }
  return out;
}

/** Открытый дом: интерьер из раскладок арен (комнаты, крест) и 2–3 двери на разных сторонах — срез через здание */
function house(a: Arena, rng: Rng, r: Rect, b: Build): void {
  const H = D.house;
  const wide = r.w >= r.h;
  if (Math.max(r.w, r.h) >= H.layoutMin[0] && Math.min(r.w, r.h) >= H.layoutMin[1])
    stamp(a, rng, r, rng.pick(H.layouts) as ArchKey, true, !wide);
  else {
    fill(a, r.x, r.y, r.w, r.h);
    fill(a, r.x + 1, r.y + 1, r.w - 2, r.h - 2, false);
  }
  for (const side of shuffle(rng, [0, 1, 2, 3]).slice(0, range(rng, H.doors)))
    doorway(a, rng, r, side, range(rng, H.door), 3);
  b.houses.push(r);
}

function blocks(a: Arena, rng: Rng, r: Rect, b: Build): void {
  const H = D.house;
  const solidChance = Math.min(H.solidMax, H.solidChance + (b.level - 1) * H.solidPerLevel);
  const all = lots(rng, r, b, []);
  const open = all.map(() => !rng.chance(solidChance));
  if (!open.includes(true)) open[rng.int(0, all.length - 1)] = true;
  all.forEach((lot, i) => {
    if (open[i]) house(a, rng, lot, b);
    else {
      fill(a, lot.x, lot.y, lot.w, lot.h);
      b.solidHouses++;
    }
  });
}

/** Те же дома, но побитые: дыры в стенах, обвалившиеся углы, проломы внутри, завалы */
function ruins(a: Arena, rng: Rng, r: Rect, b: Build): void {
  const R = D.ruins;
  for (const lot of lots(rng, r, b, [])) {
    house(a, rng, lot, b);
    for (let n = Math.round((2 * (lot.w + lot.h)) / R.cellsPerHole); n > 0; n--)
      doorway(a, rng, lot, rng.int(0, 3), range(rng, R.hole), rng.int(1, 3));
    if (rng.chance(R.cornerChance)) {
      const cw = range(rng, R.corner);
      const ch = range(rng, R.corner);
      fill(
        a,
        rng.chance(0.5) ? lot.x : lot.x + lot.w - cw,
        rng.chance(0.5) ? lot.y : lot.y + lot.h - ch,
        cw,
        ch,
        false,
      );
    }
    for (let n = range(rng, R.breaches); n > 0; n--)
      fill(a, rng.int(lot.x + 1, lot.x + lot.w - 4), rng.int(lot.y + 1, lot.y + lot.h - 4), 3, 3, false);
    for (let n = range(rng, R.rubble), tries = 30; n > 0 && tries > 0; tries--) {
      const [bw, bh] = rng.pick(R.rubbleSizes);
      const x = rng.int(lot.x, lot.x + lot.w - bw);
      const y = rng.int(lot.y, lot.y + lot.h - bh);
      if (!isFreeRect(a, x - 2, y - 2, bw + 4, bh + 4)) continue;
      fill(a, x, y, bw, bh);
      n--;
    }
  }
}

/** Длинные цеха вдоль квартала: полосы и перегородки (lanes), ворота в торцах, боковые двери в проезд между цехами */
function factory(a: Arena, rng: Rng, r: Rect, b: Build): void {
  const F = D.factory;
  const wide = r.w >= r.h;
  const across = wide ? r.h : r.w;
  const n = Math.max(1, Math.round(across / F.hallSpan));
  const span = Math.floor((across - (n - 1) * F.gap) / n);
  for (let k = 0; k < n; k++) {
    const off = k * (span + F.gap);
    const size = k === n - 1 ? across - off : span;
    const hall: Rect = wide ? { x: r.x, y: r.y + off, w: r.w, h: size } : { x: r.x + off, y: r.y, w: size, h: r.h };
    stamp(a, rng, hall, 'lanes', true, !wide);
    doorway(a, rng, hall, wide ? 2 : 0, F.gate, 3);
    doorway(a, rng, hall, wide ? 3 : 1, F.gate, 3);
    for (let d = range(rng, F.sideDoors); d > 0; d--) doorway(a, rng, hall, wide ? rng.int(0, 1) : rng.int(2, 3), 3, 3);
    b.houses.push(hall);
    if (k < n - 1)
      b.alleys.push(
        wide
          ? { x: r.x, y: r.y + off + span, w: r.w, h: F.gap, rank: 2, horizontal: true }
          : { x: r.x + off + span, y: r.y, w: F.gap, h: r.h, rank: 2, horizontal: false },
      );
  }
}

/** Открытая площадь: ряды ларьков вдоль длинной стороны, в большой — пустая середина */
function market(a: Arena, rng: Rng, r: Rect): void {
  const M = D.market;
  const stall = rng.pick(M.stalls);
  const wide = r.w >= r.h;
  const sw = wide ? stall[0] : stall[1];
  const sh = wide ? stall[1] : stall[0];
  const along = range(rng, M.aisleAlong);
  const across = range(rng, M.aisleAcross);
  const stepX = sw + (wide ? along : across);
  const stepY = sh + (wide ? across : along);
  for (let y = r.y + M.margin; y + sh <= r.y + r.h - M.margin; y += stepY)
    for (let x = r.x + M.margin; x + sw <= r.x + r.w - M.margin; x += stepX)
      if (!rng.chance(M.gapChance)) fill(a, x, y, sw, sh);
  if (Math.min(r.w, r.h) >= M.plazaFromSide) {
    const pw = Math.round(r.w * M.plazaFrac);
    const ph = Math.round(r.h * M.plazaFrac);
    fill(a, r.x + ((r.w - pw) >> 1), r.y + ((r.h - ph) >> 1), pw, ph, false);
  }
}

/** Двор-кольцо: сплошные корпуса по периметру, арки внутрь, во дворе — раскладка ring */
function yard(a: Arena, rng: Rng, r: Rect): void {
  const Y = D.yard;
  const t = range(rng, Y.thickness);
  const court: Rect = { x: r.x + t, y: r.y + t, w: r.w - 2 * t, h: r.h - 2 * t };
  fill(a, r.x, r.y, r.w, r.h);
  fill(a, court.x, court.y, court.w, court.h, false);
  const wide = court.w >= court.h;
  if (Math.max(court.w, court.h) >= Y.courtMin[0] && Math.min(court.w, court.h) >= Y.courtMin[1])
    stamp(a, rng, court, 'ring', false, !wide);
  for (const side of shuffle(rng, [0, 1, 2, 3]).slice(0, range(rng, Y.arches)))
    doorway(a, rng, { x: r.x, y: r.y, w: r.w, h: r.h }, side, range(rng, Y.arch), t + 2);
}

/** Почти пусто: редкие деревья-колонны и, бывает, пруд */
function park(a: Arena, rng: Rng, r: Rect): void {
  const K = D.park;
  if (rng.chance(K.pondChance)) {
    const pw = range(rng, K.pond);
    const ph = range(rng, K.pond);
    const x = rng.int(r.x + 4, Math.max(r.x + 4, r.x + r.w - pw - 4));
    const y = rng.int(r.y + 4, Math.max(r.y + 4, r.y + r.h - ph - 4));
    fill(a, x, y, pw, ph);
    // скруглённые углы
    for (const [cx, cy] of [
      [x, y],
      [x + pw - 1, y],
      [x, y + ph - 1],
      [x + pw - 1, y + ph - 1],
    ])
      fill(a, cx, cy, 1, 1, false);
  }
  const count = Math.round((r.w * r.h) / K.cellsPerTree);
  for (let n = count, tries = count * 10; n > 0 && tries > 0; tries--) {
    const [bw, bh] = rng.pick(K.sizes);
    const x = rng.int(r.x + 1, r.x + r.w - bw - 1);
    const y = rng.int(r.y + 1, r.y + r.h - bh - 1);
    if (!isFreeRect(a, x - 2, y - 2, bw + 4, bh + 4)) continue;
    fill(a, x, y, bw, bh);
    n--;
  }
}

export const FILLERS: Record<DistrictKind, (a: Arena, rng: Rng, r: Rect, b: Build) => void> = {
  blocks,
  ruins,
  factory,
  yard,
  market,
  park,
};
