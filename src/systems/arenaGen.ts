import { CELL } from '../core/config';
import { createRng, type Rng } from '../core/rng';
import tuning from '../data/tuning/arena.json';
import type { Marking } from '../view/arenaView';
import { evolveLayout, type Scored } from './arenaGen/evolve';
import { fatFlood, mixSeed } from './arenaGen/grid';
import { LAYOUTS, arenaSize, fill } from './arenaGen/layouts';
import { createArena } from './collision';
import type { Arena, PickupKind } from './types';

/** 'open' — запасная пустая комната, если раскладка не сложилась за maxRetries попыток */
export type Archetype = 'pillars' | 'cross' | 'rooms' | 'ring' | 'lanes' | 'open';
export type Side = 'left' | 'right' | 'top' | 'bottom';

export interface LevelPlan {
  seed: number;
  level: number;
  archetype: Archetype;
  arena: Arena;
  playerStart: { x: number; y: number };
  exit: { x: number; y: number; r: number; cells: { cx: number; cy: number }[]; side: Side };
  spawnZones: { x: number; y: number }[];
  pickups: { kind: PickupKind; x: number; y: number }[];
  /** ящики и автомат — тела: клетка под ними непроходима, но в arena.solid не записана */
  crates: { x: number; y: number }[];
  deal: { x: number; y: number } | null;
  markings: Marking[];
  twist: string;
}

const T = tuning;
const ARCHETYPES = Object.keys(LAYOUTS) as (keyof typeof LAYOUTS)[];
const SIDES: Side[] = ['left', 'right', 'top', 'bottom'];
export { fatFlood };
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const px = (c: number): number => (c + 0.5) * CELL;

/** Проём в 2 клетки во внешней стене, расчищенная площадка перед ним и жёлтая разметка на ней */
function carveExit(a: Arena, rng: Rng): { exit: LevelPlan['exit']; hazard: Marking & { type: 'hazard' } } {
  const side = rng.pick(SIDES);
  const d = T.exit.apronDepth;
  const hd = T.exit.hazardDepth;
  const cells: { cx: number; cy: number }[] = [];
  let hazard;
  if (side === 'top' || side === 'bottom') {
    // в крайних третях: до выхода надо идти через всю арену
    const third = Math.floor(a.w / 3);
    const p = rng.chance(0.5) ? rng.int(3, third) : rng.int(a.w - 2 - third, a.w - 5);
    const top = side === 'top';
    cells.push({ cx: p, cy: top ? 0 : a.h - 1 }, { cx: p + 1, cy: top ? 0 : a.h - 1 });
    fill(a, p - 1, top ? 1 : a.h - 1 - d, 4, d, false);
    hazard = { type: 'hazard' as const, cx: p - 1, cy: top ? 1 : a.h - 1 - hd, w: 4, h: hd };
  } else {
    const p = rng.int(3, a.h - 5);
    const left = side === 'left';
    cells.push({ cx: left ? 0 : a.w - 1, cy: p }, { cx: left ? 0 : a.w - 1, cy: p + 1 });
    fill(a, left ? 1 : a.w - 1 - d, p - 1, d, 4, false);
    hazard = { type: 'hazard' as const, cx: left ? 1 : a.w - 1 - hd, cy: p - 1, w: hd, h: 4 };
  }
  for (const c of cells) a.solid[c.cy * a.w + c.cx] = 0;
  const x = (px(cells[0].cx) + px(cells[1].cx)) / 2;
  const y = (px(cells[0].cy) + px(cells[1].cy)) / 2;
  return { exit: { x, y, r: T.exit.radius, cells, side }, hazard };
}

/** Раскладка архетипа напрямую, без эволюции: запасной путь и «до» для сравнения */
function build(seed: number, level: number, prev: Archetype | undefined, attempt: number): LevelPlan | null {
  const rng = createRng(mixSeed(seed, level, attempt));
  const { w, h } = arenaSize(rng, level);
  const arena = createArena(w, h);
  const open = attempt > T.limits.maxRetries;
  const archetype: Archetype = open ? 'open' : rng.pick(ARCHETYPES.filter((k) => k !== prev));
  const variant = archetype === 'open' ? 'room' : LAYOUTS[archetype](arena, rng);
  return place(arena, archetype, `${archetype}:${variant}`, seed, level, rng);
}

/** Расстановка по готовой сетке стен: выход, старт, находки, ящики, автомат, спавн, надписи */
function place(
  arena: Arena,
  archetype: Archetype,
  twist: string,
  seed: number,
  level: number,
  rng: Rng,
): LevelPlan | null {
  const { w, h, solid } = arena;
  const { exit, hazard } = carveExit(arena, rng);

  // всё, куда не пролезть квадратом 2×2 от выхода, замуровываем: ни карманов, ни щелей в 1 клетку
  const ax = Math.min(exit.cells[0].cx, w - 2);
  const ay = Math.min(exit.cells[0].cy, h - 2);
  const flood = fatFlood(solid, w, h, ax, ay);
  let filled = 0;
  for (let i = 0; i < solid.length; i++)
    if (!solid[i] && !flood.cover[i]) {
      solid[i] = 1;
      filled++;
    }
  let freeCount = flood.count;
  if (freeCount < T.limits.minFreeFrac * w * h || filled > T.limits.maxFilledFrac * freeCount) return null;

  const cells: number[] = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (!solid[y * w + x]) cells.push(y * w + x);
  const cx = (i: number): number => i % w;
  const cy = (i: number): number => Math.floor(i / w);
  const dist = (i: number, j: number): number => Math.hypot(cx(i) - cx(j), cy(i) - cy(j));
  const at = (i: number): { x: number; y: number } => ({ x: px(cx(i)), y: px(cy(i)) });
  /** клетки под телами (ящики, автомат) поверх стен */
  const blocked = solid.slice();
  const roomy = (i: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (blocked[i + dy * w + dx]) return false;
    return true;
  };

  // занятые клетки: площадка выхода и всё, что уже поставлено
  const used = new Uint8Array(w * h);
  const apron = T.exit.apronDepth + 1;
  for (const i of cells)
    if (Math.abs(px(cx(i)) - exit.x) < apron * CELL && Math.abs(px(cy(i)) - exit.y) < apron * CELL) used[i] = 1;

  const minExitDist = T.exit.minDistFrac * Math.max(w, h) * CELL;
  const starts = cells.filter((i) => roomy(i) && Math.hypot(px(cx(i)) - exit.x, px(cy(i)) - exit.y) >= minExitDist);
  if (!starts.length) return null;
  const start = rng.pick(starts);
  used[start] = 1;

  const pick = (ok: (i: number) => boolean, tries = 80): number => {
    while (tries-- > 0) {
      const i = rng.pick(cells);
      if (!used[i] && ok(i)) return i;
    }
    return -1;
  };
  /** ставит тело так, чтобы толстяк по-прежнему доходил до каждой свободной клетки */
  const placeBody = (ok: (i: number) => boolean): number => {
    for (let tries = 12; tries > 0; tries--) {
      const i = pick(ok);
      if (i < 0) return -1;
      blocked[i] = 1;
      if (fatFlood(blocked, w, h, ax, ay).count === freeCount - 1) {
        freeCount--;
        used[i] = 1;
        return i;
      }
      blocked[i] = 0;
    }
    return -1;
  };
  const byWall = (i: number): boolean => !!(solid[i - 1] || solid[i + 1] || solid[i - w] || solid[i + w]);

  let deal: LevelPlan['deal'] = null;
  if (level >= T.deal.fromLevel && rng.chance(T.deal.chance)) {
    const i = placeBody((c) => byWall(c) && dist(c, start) >= T.deal.minPlayerDist);
    if (i >= 0) deal = at(i);
  }

  const crateCells: number[] = [];
  for (let n = rng.int(T.crates.min, T.crates.max); n > 0; n--) {
    const i = placeBody(
      (c) => dist(c, start) >= T.crates.minPlayerDist && crateCells.every((o) => dist(c, o) >= T.crates.minApart),
    );
    if (i >= 0) crateCells.push(i);
  }
  if (!crateCells.length) return null;

  // лечилки — в стороне от пути: из нескольких кандидатов берём самый «закутанный» стенами
  const medCells: number[] = [];
  const cover = (i: number): number => {
    let n = 0;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = cx(i) + dx;
        const y = cy(i) + dy;
        if (x < 0 || y < 0 || x >= w || y >= h || blocked[y * w + x]) n++;
      }
    return n;
  };
  for (let n = rng.int(T.medkits.min, T.medkits.max); n > 0; n--) {
    let best = -1;
    for (let k = 0; k < 8; k++) {
      const i = pick(
        (c) => dist(c, start) >= T.medkits.minPlayerDist && medCells.every((o) => dist(c, o) >= T.medkits.minApart),
        20,
      );
      if (i >= 0 && (best < 0 || cover(i) > cover(best))) best = i;
    }
    if (best >= 0) {
      used[best] = 1;
      medCells.push(best);
    }
  }
  if (!medCells.length) return null;
  const pickups: LevelPlan['pickups'] = medCells.map((i) => ({ kind: 'medkit', ...at(i) }));
  if (level === 1)
    for (const kind of T.startAmmo.kinds as PickupKind[]) {
      const i = pick((c) => dist(c, start) >= T.startAmmo.minDist && dist(c, start) <= T.startAmmo.maxDist, 400);
      if (i < 0) return null;
      used[i] = 1;
      pickups.push({ kind, ...at(i) });
    }

  // точки спавна: каждая следующая — как можно дальше от игрока и от уже выбранных
  const zoneCount = clamp(Math.round((w * h) / T.spawn.cellsPerZone), T.spawn.min, T.spawn.max);
  const pool = cells.filter((i) => !used[i] && roomy(i) && dist(i, start) >= T.spawn.minPlayerDist);
  if (pool.length < zoneCount) return null;
  const far = pool.map((i) => dist(i, start));
  const spawnZones: LevelPlan['spawnZones'] = [];
  while (spawnZones.length < zoneCount) {
    let best = 0;
    for (let k = 1; k < pool.length; k++) if (far[k] > far[best]) best = k;
    spawnZones.push(at(pool[best]));
    for (let k = 0; k < pool.length; k++) far[k] = Math.min(far[k], dist(pool[k], pool[best]));
  }

  // надписи: «ВЫХОД» у площадки, остальное — шутки на свободных полосах пола
  const F = T.floorTexts;
  const markings: Marking[] = [hazard];
  const side = exit.side;
  const inward = T.exit.hazardDepth + 1;
  const lx = side === 'left' ? inward : side === 'right' ? w - 1 - inward - 2 : hazard.cx + 0.5;
  const ly = side === 'top' ? inward : side === 'bottom' ? h - 2 - inward : hazard.cy + 1.5;
  const clear = (x: number, y: number, n: number): boolean => {
    for (let k = 0; k < n; k++) if (blocked[Math.floor(y) * w + Math.floor(x) + k]) return false;
    return true;
  };
  if (clear(lx, ly, 3)) markings.push({ type: 'text', x: lx, y: ly + 0.25, text: T.exit.text });
  const textCells: number[] = [];
  const keys = F.keys.slice();
  while (markings.length < 1 + F.count) {
    const i = pick(
      (c) =>
        cx(c) + F.runCells < w && clear(cx(c), cy(c), F.runCells) && textCells.every((o) => dist(c, o) >= F.minApart),
      200,
    );
    if (i < 0) break;
    textCells.push(i);
    const key = keys.splice(rng.int(0, keys.length - 1), 1)[0];
    markings.push({ type: 'text', x: cx(i) + 0.5, y: cy(i) + 0.25, text: key });
  }
  if (markings.length < 2) return null;

  return {
    seed,
    level,
    archetype,
    arena,
    playerStart: at(start),
    exit,
    spawnZones,
    pickups,
    crates: crateCells.map(at),
    deal,
    markings,
    twist,
  };
}

/** План из особи эволюции; null — расстановка на этой сетке не сложилась */
export function planFromGenome(s: Scored, seed: number, level: number): LevelPlan | null {
  const g = s.genome;
  const twist = `${g.parent}:${g.variant}${g.mate ? `×${g.mate}` : ''}`;
  for (let attempt = 0; attempt < T.evolve.placeTries; attempt++) {
    const arena: Arena = { w: g.w, h: g.h, solid: g.solid.slice() };
    const plan = place(arena, g.parent, twist, seed, level, createRng(mixSeed(seed, level, 0x2000 + attempt)));
    if (plan) return plan;
  }
  return null;
}

/**
 * Один сид + уровень + прошлый архетип → один и тот же план. Архетип никогда не повторяет прошлый.
 * Стены — лучшая особь эволюции раскладок; если она не сложилась — архетип напрямую, потом пустая комната.
 */
export function generateLevel(seed: number, level: number, prevArchetype?: Archetype): LevelPlan {
  for (const s of evolveLayout(seed, level, prevArchetype)?.ranked ?? []) {
    const plan = planFromGenome(s, seed, level);
    if (plan) return plan;
  }
  for (let attempt = 0; ; attempt++) {
    const plan = build(seed, level, prevArchetype, attempt);
    if (plan) return plan;
  }
}
