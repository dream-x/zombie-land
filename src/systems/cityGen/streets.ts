import type { Rng } from '../../core/rng';
import tuning from '../../data/tuning/city.json';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** rank: 0 — главная, 1 — обычная и окружная, 2 — переулок внутри квартала */
export interface Street extends Rect {
  rank: number;
  horizontal: boolean;
}
export interface Skeleton {
  /** первые четыре — окружная дорога */
  streets: Street[];
  /** участки под кварталы */
  leaves: Rect[];
  /** зал босса вместе со стенами, в углу города */
  boss: Rect;
  /** стороны зала (0 верх, 1 низ, 2 лево, 3 право), выходящие на главные улицы, а не на окружную */
  innerSides: number[];
}

const S = tuning.streets;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function shuffle<T>(rng: Rng, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function citySize(rng: Rng, level: number): { w: number; h: number } {
  const Z = tuning.size;
  const w = clamp(Z.wMin + (level - 1) * Z.wPerLevel + rng.int(0, Z.wJitter), Z.wMin, Z.wMax);
  const h = clamp(Z.hMin + (level - 1) * Z.hPerLevel + rng.int(0, Z.hJitter), Z.hMin, Z.hMax);
  return { w, h };
}

/**
 * Скелет города: окружная дорога, зал босса в углу, отрезанный двумя улицами,
 * остальное режется улицами пополам (самый большой участок первым), пока не наберётся count кварталов.
 * Улицы упираются друг в друга Т-образно — сетка выходит неровной.
 */
export function layoutStreets(rng: Rng, w: number, h: number, count: number): Skeleton {
  const P = S.perimeter;
  const x0 = 1 + P;
  const y0 = 1 + P;
  const cw = w - 2 - 2 * P;
  const ch = h - 2 - 2 * P;
  const streets: Street[] = [
    { x: 1, y: 1, w: w - 2, h: P, rank: 1, horizontal: true },
    { x: 1, y: h - 1 - P, w: w - 2, h: P, rank: 1, horizontal: true },
    { x: 1, y: y0, w: P, h: ch, rank: 1, horizontal: false },
    { x: w - 1 - P, y: y0, w: P, h: ch, rank: 1, horizontal: false },
  ];
  const B = tuning.boss;
  const bw = rng.int(B.w[0], B.w[1]) + 2;
  const bh = rng.int(B.h[0], B.h[1]) + 2;
  const left = rng.chance(0.5);
  const top = rng.chance(0.5);
  const boss: Rect = { x: left ? x0 : x0 + cw - bw, y: top ? y0 : y0 + ch - bh, w: bw, h: bh };
  const a = S.main[0];
  const b = S.main[1];
  const leaves: Rect[] = [];
  if (rng.chance(0.5)) {
    // главная улица вдоль зала на всю высоту города, короткая — под залом
    const vx = left ? x0 + bw : x0 + cw - bw - a;
    const hy = top ? y0 + bh : y0 + ch - bh - b;
    streets.push({ x: vx, y: y0, w: a, h: ch, rank: 0, horizontal: false });
    streets.push({ x: boss.x, y: hy, w: bw, h: b, rank: 1, horizontal: true });
    leaves.push({ x: boss.x, y: top ? hy + b : y0, w: bw, h: ch - bh - b });
    leaves.push({ x: left ? vx + a : x0, y: y0, w: cw - bw - a, h: ch });
  } else {
    const hy = top ? y0 + bh : y0 + ch - bh - a;
    const vx = left ? x0 + bw : x0 + cw - bw - b;
    streets.push({ x: x0, y: hy, w: cw, h: a, rank: 0, horizontal: true });
    streets.push({ x: vx, y: boss.y, w: b, h: bh, rank: 1, horizontal: false });
    leaves.push({ x: left ? vx + b : x0, y: boss.y, w: cw - bw - b, h: bh });
    leaves.push({ x: x0, y: top ? hy + a : y0, w: cw, h: ch - bh - a });
  }
  for (let depth = 1; leaves.length < count; depth++) {
    const sw = S.main[Math.min(depth, S.main.length - 1)];
    let best = -1;
    for (let i = 0; i < leaves.length; i++) {
      const l = leaves[i];
      if (Math.max(l.w, l.h) < 2 * S.minDistrict + sw) continue;
      if (best < 0 || l.w * l.h > leaves[best].w * leaves[best].h) best = i;
    }
    if (best < 0) break;
    const l = leaves[best];
    const horizontal = l.h > l.w;
    const len = horizontal ? l.h : l.w;
    const t = S.split[0] + rng.next() * (S.split[1] - S.split[0]);
    const p = clamp(Math.round(len * t - sw / 2), S.minDistrict, len - S.minDistrict - sw);
    const rank = depth === 1 ? 0 : 1;
    if (horizontal) {
      streets.push({ x: l.x, y: l.y + p, w: l.w, h: sw, rank, horizontal });
      leaves.splice(best, 1, { ...l, h: p }, { ...l, y: l.y + p + sw, h: l.h - p - sw });
    } else {
      streets.push({ x: l.x + p, y: l.y, w: sw, h: l.h, rank, horizontal });
      leaves.splice(best, 1, { ...l, w: p }, { ...l, x: l.x + p + sw, w: l.w - p - sw });
    }
  }
  // часть кварталов выходит к самому краю карты и рвёт окружную: кольцом город не обойти
  for (const l of leaves) {
    const x1 = l.x + l.w;
    const y1 = l.y + l.h;
    if (l.x === x0 && rng.chance(S.edgeChance)) {
      l.x -= P;
      l.w += P;
    }
    if (x1 === x0 + cw && rng.chance(S.edgeChance)) l.w += P;
    if (l.y === y0 && rng.chance(S.edgeChance)) {
      l.y -= P;
      l.h += P;
    }
    if (y1 === y0 + ch && rng.chance(S.edgeChance)) l.h += P;
  }
  return { streets, leaves, boss, innerSides: [top ? 1 : 0, left ? 3 : 2] };
}
