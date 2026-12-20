import { CELL } from '../core/config';
import { createRng, type Rng } from '../core/rng';
import tuning from '../data/tuning/city.json';
import type { Marking } from '../view/arenaView';
import { fatFlood, mixSeed, sealUnreachable } from './arenaGen/grid';
import { fill } from './arenaGen/layouts';
import { FILLERS, INDOOR, OUTDOOR, type Build, type DistrictKind } from './cityGen/districts';
import { placeSigns, streetMarkings, type Door, type Sign } from './cityGen/decor';
import { bfs } from './cityGen/paths';
import { placePois, type Poi } from './cityGen/pois';
import { citySize, layoutStreets, shuffle, type Rect, type Skeleton } from './cityGen/streets';
import { createArena, rayWall } from './collision';
import type { Arena, PickupKind } from './types';

/** Погода города: ясно, туман, комендантский час, ярмарка, дождь со слизью. Первый город — всегда ясно */
export type WeatherKind = 'clear' | 'fog' | 'curfew' | 'fair' | 'rain';

/** Чем открывается дверь зала: ключ; две половинки; ключ у убегающего носителя; три рубильника */
export type GoalKind = 'key' | 'halves' | 'carrier' | 'switches';
export const GOALS: readonly GoalKind[] = ['key', 'halves', 'carrier', 'switches'];
/** Часть цели: половинка, дом носителя или рубильник; district — индекс квартала (-1 — улица) */
export interface GoalPart {
  x: number;
  y: number;
  district: number;
}

export interface CityPlan {
  seed: number;
  level: number;
  arena: Arena;
  playerStart: { x: number; y: number };
  /** самая глубокая клетка далеко от двери: ключ, первая половинка, дом носителя; у рубильников — только ориентир */
  key: { x: number; y: number };
  goal: GoalKind;
  weather: WeatherKind;
  /** ключ и дом носителя — одна часть, половинки — две, рубильники — три (тела: клетка непроходима) */
  parts: GoalPart[];
  /** клетки двери в arena.solid твёрдые: сцена открывает их, когда у игрока ключ */
  bossDoor: { x: number; y: number; cells: { cx: number; cy: number }[] };
  bossArena: { cx: number; cy: number; w: number; h: number; center: { x: number; y: number } };
  districts: { kind: string; rect: { cx: number; cy: number; w: number; h: number } }[];
  spawnZones: { x: number; y: number }[];
  pickups: { kind: PickupKind; x: number; y: number }[];
  /** ящики и автоматы — тела: клетка под ними непроходима, но в arena.solid не записана */
  crates: { x: number; y: number }[];
  /** одиночные бочки на улицах, вне мест интереса: тела, как ящики, взрываются как бочки склада */
  barrels: { x: number; y: number }[];
  deals: { x: number; y: number }[];
  /** angle — радианы, atan2(dy, dx) вдоль кратчайшего пути к цели */
  signs: Sign[];
  markings: Marking[];
  /** места интереса: 6–10 на город, набор видов зависит от сида и номера города */
  pois: Poi[];
  kindCounts: Record<string, number>;
}

const T = tuning;
const px = (c: number): number => (c + 0.5) * CELL;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const range = (rng: Rng, r: number[]): number => rng.int(r[0], r[1]);

/** Виды кварталов: большим участкам — застройка, малым — открытые; самый дальний от зала босса — всегда со зданиями */
function assignKinds(rng: Rng, sk: Skeleton): DistrictKind[] {
  const big = shuffle(rng, INDOOR.slice());
  const small = shuffle(rng, OUTDOOR.slice());
  const order: DistrictKind[] = [big[0], small[0], big[1], small[1], big[2], small[2], 'blocks'];
  const chosen = order
    .slice(0, sk.leaves.length)
    .sort((p, q) => Number(INDOOR.includes(q)) - Number(INDOOR.includes(p)));
  const bySize = sk.leaves
    .map((_, i) => i)
    .sort((p, q) => sk.leaves[q].w * sk.leaves[q].h - sk.leaves[p].w * sk.leaves[p].h);
  const kinds: DistrictKind[] = [];
  bySize.forEach((leaf, n) => (kinds[leaf] = chosen[n]));
  const far = (r: Rect): number =>
    Math.hypot(r.x + r.w / 2 - sk.boss.x - sk.boss.w / 2, r.y + r.h / 2 - sk.boss.y - sk.boss.h / 2);
  let farthest = 0;
  for (let i = 1; i < sk.leaves.length; i++) if (far(sk.leaves[i]) > far(sk.leaves[farthest])) farthest = i;
  if (!INDOOR.includes(kinds[farthest])) {
    const swap = bySize[0];
    [kinds[farthest], kinds[swap]] = [kinds[swap], kinds[farthest]];
  }
  return kinds;
}

/** Дверь зала: клетки в стене и клетка улицы перед серединой двери */
function placeDoor(rng: Rng, sk: Skeleton, w: number): Door {
  const B = T.boss;
  const b = sk.boss;
  const outer = [0, 1, 2, 3].filter((s) => !sk.innerSides.includes(s));
  const side = rng.pick(rng.chance(B.outerDoorChance) ? outer : sk.innerSides);
  const len = side < 2 ? b.w : b.h;
  const p = rng.int(B.doorMargin, len - B.doorMargin - B.door);
  const cells = [];
  for (let k = 0; k < B.door; k++)
    cells.push(
      side < 2
        ? { cx: b.x + p + k, cy: side === 0 ? b.y : b.y + b.h - 1 }
        : { cx: side === 2 ? b.x : b.x + b.w - 1, cy: b.y + p + k },
    );
  const mid = cells[B.door >> 1];
  const front = (mid.cy + (side === 0 ? -1 : side === 1 ? 1 : 0)) * w + mid.cx + (side === 2 ? -1 : side === 3 ? 1 : 0);
  return { cells, front, side };
}

/** Открытый зал с 2–4 колоннами */
function carveBossHall(arena: Arena, rng: Rng, b: Rect): void {
  const B = T.boss;
  fill(arena, b.x + 1, b.y + 1, b.w - 2, b.h - 2, false);
  const n = range(rng, B.pillars);
  const spots =
    n === 2
      ? [
          [1 / 3, 1 / 2],
          [2 / 3, 1 / 2],
        ]
      : n === 3
        ? [
            [1 / 4, 1 / 3],
            [3 / 4, 1 / 3],
            [1 / 2, 2 / 3],
          ]
        : [
            [1 / 4, 1 / 3],
            [3 / 4, 1 / 3],
            [1 / 4, 2 / 3],
            [3 / 4, 2 / 3],
          ];
  for (const [fx, fy] of spots)
    fill(arena, b.x + Math.round(b.w * fx) - 1, b.y + Math.round(b.h * fy) - 1, B.pillarSize, B.pillarSize);
}

/**
 * Цель города: от сида и номера, никогда не та же, что в прошлом городе. Варианты открываются с уровня из city.json.
 * Цепочка считается с первого города: город level знает цель предыдущего без хранения.
 */
export function goalFor(seed: number, level: number): GoalKind {
  let goal: GoalKind = 'key';
  for (let l = 1; l <= level; l++) {
    const prev: GoalKind = goal;
    const open: GoalKind[] = GOALS.filter((g) => T.goals.fromLevel[g] <= l && (l === 1 || g !== prev));
    goal = open.length ? createRng(mixSeed(seed, l, 0x60a1)).pick(open) : 'key';
  }
  return goal;
}

/** Погода от сида и номера: с города fromLevel, та же два города подряд не бывает */
export function weatherFor(seed: number, level: number): WeatherKind {
  const W = T.weather;
  let weather: WeatherKind = 'clear';
  for (let l = W.fromLevel; l <= level; l++) {
    const prev: WeatherKind = weather;
    const open: WeatherKind[] = (W.kinds as WeatherKind[]).filter((k) => k !== prev);
    weather = createRng(mixSeed(seed, l, 0x3ea7)).pick(open);
  }
  return weather;
}

function build(seed: number, level: number, attempt: number, goal: GoalKind, weather: WeatherKind): CityPlan | null {
  const rng = createRng(mixSeed(seed, level, 0x3000 + attempt));
  const { w, h } = citySize(rng, level);
  const arena = createArena(w, h);
  const { solid } = arena;
  const C = T.districtCount;
  const count = clamp(C.base + Math.floor((level - 1) / C.levelsPerExtra) + rng.int(0, C.jitter), C.min, C.max);
  const sk = layoutStreets(rng, w, h, count);
  if (sk.leaves.length < C.min) return null;
  const kinds = assignKinds(rng, sk);

  // стены: зал босса пока сплошной, кварталы — каждый своим видом, потом всё непролазное для толстяка замуровано
  const b: Build = { level, alleys: [], houses: [], solidHouses: 0 };
  fill(arena, sk.boss.x, sk.boss.y, sk.boss.w, sk.boss.h);
  sk.leaves.forEach((r, i) => FILLERS[kinds[i]](arena, rng, r, b));
  const sealed = sealUnreachable(solid, w, h);
  if (sealed.filled > T.limits.maxSealedFrac * sealed.free) return null;
  let free = sealed.free;

  const door = placeDoor(rng, sk, w);
  if (solid[door.front]) return null;
  const fx = door.front % w;
  const fy = (door.front - fx) / w;
  const anchor = [
    [0, 0],
    [-1, 0],
    [0, -1],
    [-1, -1],
  ]
    .map(([dx, dy]) => [fx + dx, fy + dy])
    .find(([x, y]) => fatFlood(solid, w, h, x, y).count === free);
  if (!anchor) return null;
  const [ax, ay] = anchor;

  // баррикады поперёк переулков и окружной: тупики. Каждая — только если город остаётся связным
  const K = T.barricades;
  const lanes = [...b.alleys, ...sk.streets.slice(0, 4)];
  let barricades = 0;
  const wanted = Math.min(K.max, K.base + Math.round((level - 1) * K.perLevel));
  for (let tries = wanted * 4; barricades < wanted && tries > 0; tries--) {
    const s = rng.pick(lanes);
    const len = s.horizontal ? s.w : s.h;
    if (len < K.minStreet) continue;
    const p = rng.int(4, len - 4 - K.thickness);
    const r: Rect = s.horizontal
      ? { x: s.x + p, y: s.y, w: K.thickness, h: s.h }
      : { x: s.x, y: s.y + p, w: s.w, h: K.thickness };
    const cells: number[] = [];
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) if (!solid[y * w + x]) cells.push(y * w + x);
    if (!cells.length) continue;
    for (const i of cells) solid[i] = 1;
    if (fatFlood(solid, w, h, ax, ay).count === free - cells.length) {
      free -= cells.length;
      barricades++;
    } else for (const i of cells) solid[i] = 0;
  }
  carveBossHall(arena, rng, sk.boss);

  // ключ: в здании, далеко от двери, как можно глубже от улицы
  const cx = (i: number): number => i % w;
  const cy = (i: number): number => Math.floor(i / w);
  const at = (i: number): { x: number; y: number } => ({ x: px(cx(i)), y: px(cy(i)) });
  const dist = (i: number, j: number): number => Math.hypot(cx(i) - cx(j), cy(i) - cy(j));
  const districtOf = (i: number): number =>
    sk.leaves.findIndex((l) => cx(i) >= l.x && cx(i) < l.x + l.w && cy(i) >= l.y && cy(i) < l.y + l.h);
  const minPath = Math.ceil(T.limits.minPathFrac * (w + h));
  const dDoor = bfs(solid, w, [door.front]);
  const indoor = new Uint8Array(w * h);
  for (const r of b.houses)
    for (let y = r.y + 1; y < r.y + r.h - 1; y++)
      for (let x = r.x + 1; x < r.x + r.w - 1; x++) if (dDoor[y * w + x] >= 0) indoor[y * w + x] = 1;
  const cells: number[] = [];
  const indoorCells: number[] = [];
  const outdoorCells: number[] = [];
  for (let i = 0; i < solid.length; i++)
    if (dDoor[i] >= 0) {
      cells.push(i);
      (indoor[i] ? indoorCells : outdoorCells).push(i);
    }
  const depth = bfs(solid, w, outdoorCells);
  let farDoor = 0;
  for (const i of indoorCells) farDoor = Math.max(farDoor, dDoor[i]);
  const keyMin = Math.max(minPath, Math.floor(T.key.farFrac * farDoor));
  let key = -1;
  for (const i of indoorCells) {
    if (dDoor[i] < keyMin) continue;
    if (key < 0 || depth[i] > depth[key] || (depth[i] === depth[key] && dDoor[i] > dDoor[key])) key = i;
  }
  if (key < 0) return null;
  const dKey = bfs(solid, w, [key]);

  /** клетки под телами (ящики, автоматы) поверх стен */
  const blocked = solid.slice();
  const clearAround = (i: number, r: number): boolean => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (blocked[i + dy * w + dx]) return false;
    return true;
  };

  // старт: на окружной дороге, далеко от ключа и не у самой двери, ключ не виден
  let farKey = 0;
  const edge: number[] = [];
  for (const s of sk.streets.slice(0, 4))
    for (let y = s.y; y < s.y + s.h; y++)
      for (let x = s.x; x < s.x + s.w; x++) {
        const i = y * w + x;
        if (dKey[i] < minPath || dDoor[i] < T.start.minDoorDist || !clearAround(i, 1)) continue;
        // не внутри квартала, дотянувшегося до края: старт — на улице
        if (sk.leaves.some((l) => x >= l.x && x < l.x + l.w && y >= l.y && y < l.y + l.h)) continue;
        edge.push(i);
        farKey = Math.max(farKey, dKey[i]);
      }
  const starts = edge.filter(
    (i) => dKey[i] >= T.start.farFrac * farKey && rayWall(arena, px(cx(i)), px(cy(i)), px(cx(key)), px(cy(key))) <= 1,
  );
  if (!starts.length) return null;
  const start = rng.pick(starts);

  const used = new Uint8Array(w * h);
  const reserve = (i: number, r: number): void => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) used[i + dy * w + dx] = 1;
  };
  reserve(start, 1);
  reserve(key, 1);
  reserve(door.front, 2);

  // части цели: первая — клетка ключа; вторая половинка — так же глубоко, но в другом квартале и не видна со старта
  const G = T.goals;
  const parts = goal === 'switches' ? [] : [key];
  if (goal === 'halves') {
    const far = (i: number): boolean =>
      districtOf(i) >= 0 &&
      districtOf(i) !== districtOf(key) &&
      dist(i, key) >= G.minApart &&
      dist(i, start) >= G.minStartDist &&
      !used[i] &&
      rayWall(arena, px(cx(start)), px(cy(start)), px(cx(i)), px(cy(i))) <= 1;
    let half = -1;
    for (const pool of [indoorCells, cells]) {
      for (const i of pool) {
        if (dDoor[i] < minPath || !far(i)) continue;
        if (half < 0 || depth[i] > depth[half] || (depth[i] === depth[half] && dDoor[i] > dDoor[half])) half = i;
      }
      if (half >= 0) break;
    }
    if (half < 0) return null;
    reserve(half, 1);
    parts.push(half);
  }
  const pickFrom = (pool: number[], ok: (i: number) => boolean, tries = 200, r: Rng = rng): number => {
    while (tries-- > 0) {
      const i = r.pick(pool);
      if (!used[i] && ok(i)) return i;
    }
    return -1;
  };

  // места интереса — до указателей и находок: их тела и зоны остальное обходит
  const poiCtx = { seed, level, attempt, w, h, solid, blocked, used, sk, kinds, houses: b.houses, start, key };
  const pois = placePois({ ...poiCtx, front: door.front, ax, ay, dKey, dDoor, indoor, free });
  if (!pois) return null;
  free -= pois.reduce((n, p) => n + p.cells.length, 0);
  /** ставит тело так, чтобы толстяк по-прежнему доходил до каждой свободной клетки */
  const placeBody = (pool: number[], ok: (i: number) => boolean, r: Rng = rng): number => {
    for (let tries = 12; tries > 0; tries--) {
      const i = pickFrom(pool, ok, 200, r);
      if (i < 0) return -1;
      // посреди пустого квадрата 5×5 тело можно обойти по кругу — заливка не нужна
      const roomy = clearAround(i, 2);
      blocked[i] = 1;
      if (roomy || fatFlood(blocked, w, h, ax, ay).count === free - 1) {
        free--;
        reserve(i, 1);
        return i;
      }
      blocked[i] = 0;
    }
    return -1;
  };
  const byWall = (i: number): boolean => !!(solid[i - 1] || solid[i + 1] || solid[i - w] || solid[i + w]);

  // рубильники — тела у стен в трёх разных кварталах, подальше от старта и друг от друга
  if (goal === 'switches') {
    const order = shuffle(
      rng,
      sk.leaves.map((_, i) => i),
    );
    for (const d of order) {
      if (parts.length === 3) break;
      const r = sk.leaves[d];
      const pool: number[] = [];
      for (let y = r.y + 1; y < r.y + r.h - 1; y++)
        for (let x = r.x + 1; x < r.x + r.w - 1; x++) if (dDoor[y * w + x] >= 0) pool.push(y * w + x);
      if (!pool.length) continue;
      const i = placeBody(
        pool,
        (c) =>
          byWall(c) &&
          dDoor[c] >= minPath / 2 &&
          dist(c, start) >= G.minStartDist &&
          parts.every((o) => dist(c, o) >= G.minApart),
      );
      if (i >= 0) parts.push(i);
    }
    if (parts.length < 3) return null;
  }

  // стрелки к цели считают ворота среза закрытыми, стрелки к двери ведут к засову; частей несколько — к ближайшей
  const gates = pois.flatMap((p) => (p.kind === 'shortcut' ? p.cells : []));
  const gated = solid.slice();
  for (const g of gates) gated[g.cy * w + g.cx] = 1;
  const fields = parts.length > 1 ? parts.map((i) => bfs(gated, w, [i])) : [];
  const toGoal = gates.length || parts[0] !== key ? bfs(gated, w, parts) : dKey;
  const signs = placeSigns(rng, sk, toGoal, dDoor, used, w, h, fields);

  const dealCells: number[] = [];
  const dealCount = Math.max(
    T.weather.dealsMin[weather],
    1 + (level >= T.deals.secondFromLevel && rng.chance(T.deals.secondChance) ? 1 : 0),
  );
  for (let n = dealCount; n > 0; n--) {
    const i = placeBody(
      outdoorCells,
      (c) =>
        byWall(c) && dist(c, start) >= T.deals.minStartDist && dealCells.every((o) => dist(c, o) >= T.deals.minApart),
    );
    if (i >= 0) dealCells.push(i);
  }
  if (!dealCells.length) return null;

  // ящики — награда за крюк: две трети в зданиях
  const crateCells: number[] = [];
  // комендантский час и ярмарка — с лишними ящиками
  const extra = T.weather.cratesAdd[weather];
  for (let n = range(rng, [T.crates.min + extra, T.crates.max + extra]); n > 0; n--) {
    const i = placeBody(
      n % 3 ? indoorCells : outdoorCells,
      (c) => dist(c, start) >= T.crates.minStartDist && crateCells.every((o) => dist(c, o) >= T.crates.minApart),
    );
    if (i >= 0) crateCells.push(i);
  }
  if (crateCells.length < T.crates.min) return null;

  // лечилки — в закутках; одна — у двери босса, передышка перед боем
  const cover = (i: number): number => {
    let n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (blocked[i + dy * w + dx]) n++;
    return n;
  };
  const pickups: CityPlan['pickups'] = [];
  const drop = (kind: PickupKind, i: number): boolean => {
    if (i < 0) return false;
    used[i] = 1;
    pickups.push({ kind, ...at(i) });
    return true;
  };
  const M = T.medkits;
  if (
    !drop(
      'medkit',
      pickFrom(cells, (c) => dDoor[c] >= M.doorDist[0] && dDoor[c] <= M.doorDist[1], 2000),
    )
  )
    return null;
  const medCells: number[] = [];
  for (let n = range(rng, [M.min, M.max]); n > 0; n--) {
    let best = -1;
    for (let k = 0; k < 8; k++) {
      const i = pickFrom(
        cells,
        (c) => dist(c, start) >= M.minStartDist && medCells.every((o) => dist(c, o) >= M.minApart),
        40,
      );
      if (i >= 0 && (best < 0 || cover(i) > cover(best))) best = i;
    }
    if (drop('medkit', best)) medCells.push(best);
  }
  const A = T.ammo;
  const ammoCells: number[] = [];
  for (let n = range(rng, [A.min, A.max]); n > 0; n--) {
    const i = pickFrom(indoorCells, (c) => ammoCells.every((o) => dist(c, o) >= A.minApart));
    if (drop(A.kinds[n % A.kinds.length] as PickupKind, i)) ammoCells.push(i);
  }
  if (level === 1)
    for (const kind of A.startKinds as PickupKind[])
      if (
        !drop(
          kind,
          pickFrom(cells, (c) => dKey[start] - dKey[c] >= A.startDist[0] && dist(c, start) <= A.startDist[1], 4000),
        )
      )
        return null;

  // спавн: по одной точке на плитку карты — зомби найдутся рядом с игроком где угодно
  const spawnZones: CityPlan['spawnZones'] = [];
  const tile = T.spawn.tile;
  for (let ty = 1; ty < h - 1; ty += tile)
    for (let tx = 1; tx < w - 1; tx += tile)
      for (let tries = 8; tries > 0; tries--) {
        const i = rng.int(ty, Math.min(h - 2, ty + tile - 1)) * w + rng.int(tx, Math.min(w - 2, tx + tile - 1));
        if (dKey[i] < 0 || used[i] || !clearAround(i, 1) || dist(i, start) < T.spawn.minStartDist) continue;
        spawnZones.push(at(i));
        break;
      }

  // одиночные бочки у стен улиц, вне мест интереса: свой поток случайных чисел — остальной город от них не меняется
  const LB = T.looseBarrels;
  const brng = createRng(mixSeed(seed, level, 0x6000 + attempt));
  const taken = new Uint8Array(w * h);
  for (const q of pois) {
    const r = q.rect;
    for (let y = Math.max(0, r.cy - LB.poiPad); y < Math.min(h, r.cy + r.h + LB.poiPad); y++)
      for (let x = Math.max(0, r.cx - LB.poiPad); x < Math.min(w, r.cx + r.w + LB.poiPad); x++) taken[y * w + x] = 1;
  }
  for (const z of spawnZones) taken[Math.floor(z.y / CELL) * w + Math.floor(z.x / CELL)] = 1;
  const street: number[] = [];
  for (const s of sk.streets)
    for (let y = s.y; y < s.y + s.h; y++)
      for (let x = s.x; x < s.x + s.w; x++) {
        const i = y * w + x;
        if (dDoor[i] >= 0 && !taken[i] && byWall(i) && districtOf(i) < 0) street.push(i);
      }
  const barrelCells: number[] = [];
  for (let n = street.length ? range(brng, LB.count) : 0; n > 0; n--) {
    const i = placeBody(
      street,
      (c) =>
        dist(c, start) >= LB.minStartDist &&
        dist(c, door.front) >= LB.minDoorDist &&
        barrelCells.every((o) => dist(c, o) >= LB.minApart),
      brng,
    );
    if (i >= 0) barrelCells.push(i);
  }

  const markings = streetMarkings(rng, sk, door, blocked, w, h);

  const kindCounts: Record<string, number> = {
    attempts: attempt + 1,
    districts: kinds.length,
    houses: b.houses.length,
    solidHouses: b.solidHouses,
    alleys: b.alleys.length,
    barricades,
    barrels: barrelCells.length,
    sealed: sealed.filled,
    free,
    signs: signs.length,
    pois: pois.length,
    spawnZones: spawnZones.length,
    pathStartKey: dKey[start],
    pathKeyDoor: dDoor[key],
  };
  for (const k of kinds) kindCounts[k] = (kindCounts[k] ?? 0) + 1;

  const hall = sk.boss;
  return {
    seed,
    level,
    arena,
    playerStart: at(start),
    key: at(key),
    goal,
    weather,
    parts: parts.map((i) => ({ ...at(i), district: districtOf(i) })),
    bossDoor: {
      x: (px(door.cells[0].cx) + px(door.cells[door.cells.length - 1].cx)) / 2,
      y: (px(door.cells[0].cy) + px(door.cells[door.cells.length - 1].cy)) / 2,
      cells: door.cells,
    },
    bossArena: {
      cx: hall.x + 1,
      cy: hall.y + 1,
      w: hall.w - 2,
      h: hall.h - 2,
      center: { x: (hall.x + hall.w / 2) * CELL, y: (hall.y + hall.h / 2) * CELL },
    },
    districts: sk.leaves.map((r, i) => ({ kind: kinds[i], rect: { cx: r.x, cy: r.y, w: r.w, h: r.h } })),
    spawnZones,
    pickups,
    crates: crateCells.map(at),
    barrels: barrelCells.map(at),
    deals: dealCells.map(at),
    signs,
    markings,
    pois,
    kindCounts,
  };
}

/** Один сид + номер города → один и тот же план. Перебирает попытки, пока город не сложится. goal — отладка (&goal=) */
export function generateCity(
  seed: number,
  level: number,
  goal: GoalKind = goalFor(seed, level),
  weather: WeatherKind = weatherFor(seed, level),
): CityPlan {
  for (let attempt = 0; ; attempt++) {
    const plan = build(seed, level, attempt, goal, weather);
    if (plan) return plan;
  }
}
