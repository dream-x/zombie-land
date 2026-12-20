import { CELL } from '../../core/config';
import type { Rng } from '../../core/rng';
import arenaTuning from '../../data/tuning/arena.json';
import tuning from '../../data/tuning/city.json';
import type { Marking } from '../../view/arenaView';
import { tracePath } from './paths';
import type { Skeleton } from './streets';

/** Дверь зала босса: клетки в стене, клетка улицы перед серединой, сторона зала (0 верх, 1 низ, 2 лево, 3 право) */
export interface Door {
  cells: { cx: number; cy: number }[];
  front: number;
  side: number;
}
export interface Sign {
  x: number;
  y: number;
  angle: number;
  target: 'key' | 'boss';
  /** цель из нескольких частей: направление и путь в клетках к каждой — вид показывает ближайшую несобранную */
  parts?: { angle: number; d: number }[];
}

const range = (rng: Rng, r: number[]): number => rng.int(r[0], r[1]);

/**
 * Указатели на перекрёстках и вдоль улиц, парой: к ключу и, в соседней клетке, к двери босса.
 * Стрелка — туда, куда кратчайший путь уйдёт через несколько клеток. Занятые клетки помечает в used.
 */
export function placeSigns(
  rng: Rng,
  sk: Skeleton,
  dKey: Int32Array,
  dDoor: Int32Array,
  used: Uint8Array,
  w: number,
  h: number,
  parts: Int32Array[] = [],
): Sign[] {
  const G = tuning.signs;
  const cx = (i: number): number => i % w;
  const cy = (i: number): number => Math.floor(i / w);
  const spots: number[] = [];
  const addSpot = (x: number, y: number): void => {
    const i = Math.floor(y) * w + Math.floor(x);
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1 || dKey[i] < 0 || used[i]) return;
    if (spots.every((o) => Math.hypot(cx(o) - cx(i), cy(o) - cy(i)) >= G.minApart)) spots.push(i);
  };
  for (const s of sk.streets.slice(4)) {
    if (s.horizontal) {
      addSpot(s.x - 2, s.y + s.h / 2);
      addSpot(s.x + s.w + 1, s.y + s.h / 2);
    } else {
      addSpot(s.x + s.w / 2, s.y - 2);
      addSpot(s.x + s.w / 2, s.y + s.h + 1);
    }
  }
  for (const s of sk.streets) {
    const len = s.horizontal ? s.w : s.h;
    for (let p = rng.int(5, G.spacing[0]); p < len - 3; p += range(rng, G.spacing))
      addSpot(s.horizontal ? s.x + p : s.x + s.w / 2, s.horizontal ? s.y + s.h / 2 : s.y + p);
  }
  const signs: Sign[] = [];
  for (const spot of spots)
    for (const target of ['key', 'boss'] as const) {
      const field = target === 'key' ? dKey : dDoor;
      const cell =
        target === 'key'
          ? spot
          : ([spot + 2, spot + 2 * w, spot - 2, spot - 2 * w].find((n) => field[n] >= 0 && !used[n]) ?? -1);
      if (cell < 0 || used[cell] || field[cell] < G.minTargetDist) continue;
      const along = (f: Int32Array): number => {
        const ahead = tracePath(f, w, cell, G.lookahead).pop()!;
        return Math.atan2(cy(ahead) - cy(cell), cx(ahead) - cx(cell));
      };
      used[cell] = 1;
      const sign: Sign = { x: (cx(cell) + 0.5) * CELL, y: (cy(cell) + 0.5) * CELL, angle: along(field), target };
      if (target === 'key' && parts.length > 1) sign.parts = parts.map((f) => ({ angle: along(f), d: f[cell] }));
      signs.push(sign);
    }
  return signs;
}

/** Разметка: штриховка и надпись у двери босса, зебры в концах улиц, пунктир по главным, надписи-шутки */
export function streetMarkings(
  rng: Rng,
  sk: Skeleton,
  door: Door,
  blocked: Uint8Array,
  w: number,
  h: number,
): Marking[] {
  const R = tuning.markings;
  const dw = tuning.boss.door;
  const markings: Marking[] = [];
  const isClear = (x: number, y: number, rw: number, rh: number): boolean => {
    for (let yy = y; yy < y + rh; yy++)
      for (let xx = x; xx < x + rw; xx++)
        if (xx < 1 || yy < 1 || xx >= w - 1 || yy >= h - 1 || blocked[yy * w + xx]) return false;
    return true;
  };
  const hazard = (x: number, y: number, rw: number, rh: number): void => {
    if (isClear(x, y, rw, rh)) markings.push({ type: 'hazard', cx: x, cy: y, w: rw, h: rh });
  };
  const d0 = door.cells[0];
  const zd = R.zebraDepth;
  if (door.side < 2) {
    const out = door.side === 0 ? -1 : 1;
    hazard(d0.cx, out < 0 ? d0.cy - zd : d0.cy + 1, dw, zd);
    const ty = d0.cy + out * (zd + 1);
    if (isClear(d0.cx, ty, dw, 1)) markings.push({ type: 'text', x: d0.cx, y: ty + 0.25, text: R.doorText });
  } else {
    const out = door.side === 2 ? -1 : 1;
    hazard(out < 0 ? d0.cx - zd : d0.cx + 1, d0.cy, zd, dw);
    const tx = d0.cx + out * (zd + 1);
    if (isClear(tx, d0.cy, 1, dw)) markings.push({ type: 'text', x: tx + 0.75, y: d0.cy, text: R.doorText, angle: 90 });
  }
  for (const s of sk.streets.slice(4)) {
    if (s.horizontal) {
      hazard(s.x + 1, s.y, zd, s.h);
      hazard(s.x + s.w - 1 - zd, s.y, zd, s.h);
    } else {
      hazard(s.x, s.y + 1, s.w, zd);
      hazard(s.x, s.y + s.h - 1 - zd, s.w, zd);
    }
    if (s.rank > 0) continue;
    const len = s.horizontal ? s.w : s.h;
    for (let p = 5; p < len - 5; p += R.dashStep)
      if (s.horizontal) hazard(s.x + p, s.y + (s.h >> 1), R.dashLen, 1);
      else hazard(s.x + (s.w >> 1), s.y + p, 1, R.dashLen);
  }
  const keys = arenaTuning.floorTexts.keys.slice();
  const placed: { x: number; y: number }[] = [];
  for (let n = range(rng, R.texts), tries = 60; n > 0 && tries > 0 && keys.length; tries--) {
    const s = rng.pick(sk.streets);
    const p = rng.int(3, (s.horizontal ? s.w : s.h) - 3 - R.textRun);
    const x = s.horizontal ? s.x + p : s.x + (s.w >> 1);
    const y = s.horizontal ? s.y + (s.h >> 1) : s.y + p;
    if (!isClear(x, y, s.horizontal ? R.textRun : 1, s.horizontal ? 1 : R.textRun)) continue;
    if (placed.some((o) => Math.hypot(o.x - x, o.y - y) < R.textApart)) continue;
    placed.push({ x, y });
    const text = keys.splice(rng.int(0, keys.length - 1), 1)[0];
    markings.push(
      s.horizontal ? { type: 'text', x, y: y + 0.25, text } : { type: 'text', x: x + 0.75, y, text, angle: 90 },
    );
    n--;
  }
  return markings;
}
