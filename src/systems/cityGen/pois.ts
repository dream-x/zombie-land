import { CELL } from '../../core/config';
import { createRng } from '../../core/rng';
import tuning from '../../data/tuning/city.json';
import { fatFlood, mixSeed } from '../arenaGen/grid';
import type { PickupKind } from '../types';
import { INDOOR, type DistrictKind } from './districts';
import { bfs, tracePath } from './paths';
import { shuffle, type Rect, type Skeleton } from './streets';

/** Места интереса. Порядок — порядок расстановки: сначала те, что привязаны к маршруту и к зданиям */
export const POI_KINDS = [
  'shortcut',
  'mines',
  'siren',
  'dark',
  'vault',
  'ambush',
  'warden',
  'courier',
  'roulette',
  'nest',
  'slime',
  'barrels',
] as const;
export type PoiKind = (typeof POI_KINDS)[number];

type Cell = { cx: number; cy: number };
type Spot = { x: number; y: number };

/** Что у места внутри; у каждого вида свой набор полей */
export interface PoiData {
  /** точки, px: бочки, мины, предохранители склада, будка сирены, фонари, выходы засады и плевунов */
  spots?: Spot[];
  /** клетки: ворота, решётка склада, двери засады, растяжка сирены */
  cells?: Cell[];
  /** лужа слизи: круги, px */
  blobs?: { x: number; y: number; r: number }[];
  /** что лежит внутри: видно сразу (засада, тёмный квартал) или выдаётся наградой (склад) */
  loot?: { kind: PickupKind; x: number; y: number }[];
  /** ворота: единичная нормаль в сторону засова — открыть можно только оттуда */
  nx?: number;
  ny?: number;
  /** ворота: на сколько клеток открытый срез сокращает путь ключ → дверь босса */
  saving?: number;
}

export interface Poi {
  id: number;
  kind: PoiKind;
  /** якорь места, px */
  x: number;
  y: number;
  /** зона места в клетках */
  rect: { cx: number; cy: number; w: number; h: number };
  /** клетки под телами места: непроходимы, пока тело цело; в arena.solid не записаны (как ящики) */
  cells: Cell[];
  /** свободная точка в нескольких клетках от места: отсюда оно видно (отладка, тесты) */
  approach: Spot;
  data: PoiData;
}

/** Состояние генератора города, с которым работает расстановка мест */
export interface PoiCtx {
  seed: number;
  level: number;
  attempt: number;
  w: number;
  h: number;
  solid: Uint8Array;
  /** стены и тела; места добавляют сюда свои тела */
  blocked: Uint8Array;
  used: Uint8Array;
  sk: Skeleton;
  kinds: DistrictKind[];
  houses: Rect[];
  start: number;
  key: number;
  /** клетка улицы перед дверью босса */
  front: number;
  /** угол квадрата 2×2, от которого генератор проверяет связность для толстяка */
  ax: number;
  ay: number;
  dKey: Int32Array;
  dDoor: Int32Array;
  indoor: Uint8Array;
  /** свободных клеток с учётом тел; уменьшается на каждое тело места */
  free: number;
}

const P = tuning.pois;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Виды мест этого города: зависят от сида и номера; у соседних городов наборы разные */
export function poiKindsFor(seed: number, level: number, pick: { int(a: number, b: number): number }): {
  required: PoiKind;
  banned: PoiKind;
  count: number;
} {
  // порядок ротации зависит только от сида похода: город level обязан иметь вид, запрещённый городу level + 1
  const rot = shuffle(createRng(mixSeed(seed, 0, 0x5eed)), P.rotation.slice()) as PoiKind[];
  const K = P.kinds;
  return {
    banned: rot[level % rot.length],
    required: rot[(level + 1) % rot.length],
    count: clamp(K.base + Math.floor((level - 1) / K.levelsPerExtra) + pick.int(0, K.jitter), K.min, K.max),
  };
}

/**
 * Места интереса города: 6–10 штук, 4+ видов. Свой поток случайных чисел — стены, ключ и старт от мест не зависят.
 * Тела мест записывает в c.blocked / c.used и уменьшает c.free. null — город не сложился.
 */
export function placePois(c: PoiCtx): Poi[] | null {
  const { w, h, solid, blocked, used } = c;
  const rng = createRng(mixSeed(c.seed, c.level, 0x5000 + c.attempt));
  const cx = (i: number): number => i % w;
  const cy = (i: number): number => Math.floor(i / w);
  const at = (i: number): Spot => ({ x: (cx(i) + 0.5) * CELL, y: (cy(i) + 0.5) * CELL });
  const cell = (i: number): Cell => ({ cx: cx(i), cy: cy(i) });
  const dist = (i: number, j: number): number => Math.hypot(cx(i) - cx(j), cy(i) - cy(j));
  const dStart = bfs(solid, w, [c.start]);
  const toKey = tracePath(c.dKey, w, c.start);
  const toDoor = tracePath(c.dDoor, w, c.key);
  // клетки рядом с маршрутом старт → ключ → дверь: место у маршрута игрок точно увидит
  const route = new Uint8Array(w * h);
  for (const i of [...toKey, ...toDoor])
    for (let y = Math.max(0, cy(i) - P.routeNear); y <= Math.min(h - 1, cy(i) + P.routeNear); y++)
      for (let x = Math.max(0, cx(i) - P.routeNear); x <= Math.min(w - 1, cx(i) + P.routeNear); x++) route[y * w + x] = 1;

  const pois: Poi[] = [];
  const open = (i: number): boolean => !blocked[i] && !used[i] && dStart[i] >= 0;
  const clear = (i: number, r: number): boolean => {
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = cx(i) + dx;
        const y = cy(i) + dy;
        if (x < 0 || y < 0 || x >= w || y >= h || blocked[y * w + x]) return false;
      }
    return true;
  };
  const byWall = (i: number): boolean => !!(solid[i - 1] || solid[i + 1] || solid[i - w] || solid[i + w]);
  const spread = (i: number): number => {
    let d = Infinity;
    for (const p of pois) d = Math.min(d, Math.hypot(p.x / CELL - cx(i) - 0.5, p.y / CELL - cy(i) - 0.5));
    return d;
  };
  /** место не лепится к другим местам, к старту, ключу и двери босса */
  const apart = (i: number): boolean =>
    spread(i) >= P.minApart &&
    dist(i, c.start) >= P.minStartDist &&
    dist(i, c.key) >= P.minKeyDist &&
    dist(i, c.front) >= P.minDoorDist;
  /** случайная подходящая клетка; из нескольких кандидатов — самая далёкая от уже расставленных мест */
  const pick = (ok: (i: number) => boolean, tries = 500): number => {
    let best = -1;
    let bestD = -1;
    for (let found = 0; tries > 0 && found < P.candidates; tries--) {
      const i = rng.int(1, h - 2) * w + rng.int(1, w - 2);
      if (!open(i) || !apart(i) || !ok(i)) continue;
      found++;
      const d = spread(i);
      if (d > bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  };

  // тела ставятся «транзакцией»: место не сложилось — rollback возвращает клетки
  const marks: number[] = [];
  const body = (i: number, force = false): boolean => {
    if (!open(i)) return false;
    const roomy = clear(i, 2);
    blocked[i] = 1;
    if (!force && !roomy && fatFlood(blocked, w, h, c.ax, c.ay).count !== c.free - 1) {
      blocked[i] = 0;
      return false;
    }
    c.free--;
    used[i] = 1;
    marks.push(i);
    return true;
  };
  const rollback = (n: number): void => {
    while (marks.length > n) {
      const i = marks.pop()!;
      blocked[i] = used[i] = 0;
      c.free++;
    }
  };
  const bounds = (cells: number[], pad = 0): Poi['rect'] => {
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    for (const i of cells) {
      x0 = Math.min(x0, cx(i));
      y0 = Math.min(y0, cy(i));
      x1 = Math.max(x1, cx(i));
      y1 = Math.max(y1, cy(i));
    }
    return { cx: x0 - pad, cy: y0 - pad, w: x1 - x0 + 1 + 2 * pad, h: y1 - y0 + 1 + 2 * pad };
  };
  /** свободная клетка в steps шагах от места по кратчайшему пути к старту */
  const approachOf = (i: number, steps = 4): number => {
    const path = tracePath(dStart, w, i, steps + 8);
    for (let k = Math.min(steps, path.length - 1); k < path.length; k++) if (!blocked[path[k]]) return path[k];
    return path[path.length - 1];
  };
  const add = (
    kind: PoiKind,
    anchor: number,
    rect: Poi['rect'],
    bodies: number[],
    approach: number,
    data: PoiData,
  ): boolean => {
    pois.push({ id: pois.length, kind, ...at(anchor), rect, cells: bodies.map(cell), approach: at(approach), data });
    used[approach] = used[anchor] = 1;
    // рядом с телом места генератор больше ничего не ставит
    for (const b of bodies)
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) used[b + dy * w + dx] = 1;
    return true;
  };
  /** поперечное сечение прохода через клетку: от стены до стены; null — шире max или в нём что-то стоит */
  const section = (i: number, alongX: boolean, max = P.maxLane): number[] | null => {
    const step = alongX ? w : 1;
    let a = i;
    while (!solid[a - step]) a -= step;
    const out: number[] = [];
    for (let j = a; !solid[j]; j += step) {
      if (out.length >= max || blocked[j] || used[j]) return null;
      out.push(j);
    }
    return out;
  };
  /** путь через клетку k идёт прямо: 1 — вдоль X, 0 — вдоль Y, -1 — поворот */
  const straight = (path: number[], k: number): number => {
    if (k < 1 || k > path.length - 2) return -1;
    if (cy(path[k - 1]) === cy(path[k + 1])) return 1;
    return cx(path[k - 1]) === cx(path[k + 1]) ? 0 : -1;
  };
  const lootAt = (kinds: string[], cells: number[]): NonNullable<PoiData['loot']> =>
    cells.map((i, n) => ({ kind: kinds[n % kinds.length] as PickupKind, ...at(i) }));
  const inRect = (i: number, r: Rect, inset = 0): boolean =>
    cx(i) >= r.x + inset && cx(i) < r.x + r.w - inset && cy(i) >= r.y + inset && cy(i) < r.y + r.h - inset;

  // ------------------------------------------------------------------ виды

  /** Ворота поперёк кратчайшего пути ключ → дверь: закрыты — обход, открыты (с засова, со стороны ключа) — срез */
  const shortcut = (): boolean => {
    const S = P.shortcut;
    const n = toDoor.length;
    if (n < 24) return false;
    const base = bfs(blocked, w, [c.front])[c.key];
    if (base < 0) return false;
    let best: { cells: number[]; k: number; saving: number } | null = null;
    const stepK = Math.max(1, Math.floor((n - 16) / S.samples));
    for (let k = 8 + rng.int(0, stepK - 1); k < n - 8; k += stepK) {
      const dir = straight(toDoor, k);
      if (dir < 0 || !apart(toDoor[k])) continue;
      const sec = section(toDoor[k], dir === 1);
      if (!sec || sec.length < 2) continue;
      for (const j of sec) blocked[j] = 1;
      const whole = fatFlood(blocked, w, h, c.ax, c.ay).count === c.free - sec.length;
      const d = whole ? bfs(blocked, w, [c.front])[c.key] : -1;
      for (const j of sec) blocked[j] = 0;
      if (d - base >= S.minSaving && (!best || d - base > best.saving)) best = { cells: sec, k, saving: d - base };
    }
    if (!best) return false;
    const i = toDoor[best.k];
    const prev = toDoor[best.k - 1];
    for (const j of best.cells) {
      blocked[j] = used[j] = 1;
      c.free--;
    }
    return add('shortcut', i, bounds(best.cells), best.cells, toDoor[best.k - 3], {
      cells: best.cells.map(cell),
      nx: cx(prev) - cx(i),
      ny: cy(prev) - cy(i),
      saving: best.saving,
    });
  };

  // клетки опасных полос (мины, растяжки): город проходим, даже если обойти их все разом
  const danger: number[] = [];
  /** клетка маршрута перед полосой, на которой ничего не стоит */
  const before = (path: number[], k: number): number => {
    while (k > 0 && (blocked[path[k]] || used[path[k]])) k--;
    return path[k];
  };
  /** Прямой кусок маршрута в узком проходе; годится, только если его можно обойти */
  const strip = (len: number, minLane: number): { path: number[]; k0: number; rows: number[][] } | null => {
    const path = rng.chance(0.5) ? toKey : toDoor;
    if (path.length < len + 20) return null;
    for (let tries = 40; tries > 0; tries--) {
      const k0 = rng.int(8, path.length - 9 - len);
      const dir = straight(path, k0);
      if (dir < 0 || !apart(path[k0 + (len >> 1)])) continue;
      const rows: number[][] = [];
      for (let k = k0; k < k0 + len; k++) {
        const s = straight(path, k) === dir ? section(path[k], dir === 1) : null;
        if (!s || s.length < minLane || (rows.length && (s.length !== rows[0].length || dist(s[0], rows[0][0]) !== k - k0)))
          break;
        rows.push(s);
      }
      if (rows.length < len) continue;
      const all = [...danger, ...rows.flat()];
      for (const j of all) blocked[j] = 1;
      const whole = fatFlood(blocked, w, h, c.ax, c.ay).count === c.free - all.length;
      for (const j of all) blocked[j] = 0;
      if (whole) return { path, k0, rows };
    }
    return null;
  };

  /** Мины на коротком пути: в каждом ряду есть щель, щель гуляет не больше чем на клетку за ряд */
  const mines = (): boolean => {
    const M = P.mines;
    const s = strip(rng.int(M.length[0], M.length[1]), M.minLane);
    if (!s) return false;
    const width = s.rows[0].length;
    let gap = rng.int(0, width - 1);
    const spots: Spot[] = [];
    for (const row of s.rows) {
      const prev = gap;
      gap = clamp(gap + rng.int(-1, 1), 0, width - 1);
      const mined = row.filter((_, q) => q !== gap && q !== prev && rng.chance(M.density));
      if (!mined.length) mined.push(row[gap === 0 || prev === 0 ? width - 1 : 0]);
      for (const j of mined) spots.push(at(j));
    }
    const all = s.rows.flat();
    const approach = before(s.path, s.k0 - 4);
    for (const j of all) used[j] = 1;
    danger.push(...all);
    return add('mines', s.path[s.k0 + (s.rows.length >> 1)], bounds(all), [], approach, { spots });
  };

  /** Растяжка поперёк прохода (с щелью у стены) и будка сирены за ней */
  const siren = (): boolean => {
    const s = strip(1, P.siren.minLane);
    if (!s) return false;
    const sec = s.rows[0];
    const i = s.path[s.k0];
    const along = s.path[s.k0 + 1] - i;
    const n0 = marks.length;
    const ends = rng.chance(0.5) ? [sec[0], sec[sec.length - 1]] : [sec[sec.length - 1], sec[0]];
    let box = -1;
    for (const e of ends) for (const k of [2, 3, -2, -3]) if (box < 0 && body(e + along * k)) box = e + along * k;
    if (box < 0) return (rollback(n0), false);
    // щель — у стены напротив будки: внимательный пройдёт боком
    const wire = sec.filter((j) => j !== (dist(box, sec[0]) < dist(box, sec[sec.length - 1]) ? sec[sec.length - 1] : sec[0]));
    const approach = before(s.path, s.k0 - 4);
    for (const j of sec) used[j] = 1;
    danger.push(...sec);
    return add('siren', i, bounds(sec), [box], approach, { cells: wire.map(cell), spots: [at(box)] });
  };

  /** Квартал без света: фонарь у входа со стороны старта и ещё один в глубине, внутри — лишние припасы */
  const dark = (): boolean => {
    const D = P.dark;
    const order = shuffle(
      rng,
      c.sk.leaves.map((_, i) => i),
    ).sort((p, q) => Number(INDOOR.includes(c.kinds[q])) - Number(INDOOR.includes(c.kinds[p])));
    for (const li of order) {
      const r = c.sk.leaves[li];
      if (inRect(c.start, r) || inRect(c.key, r)) continue;
      const mid = (r.y + (r.h >> 1)) * w + r.x + (r.w >> 1);
      let anchor = -1;
      for (let i = 0; i < solid.length; i++)
        if (inRect(i, r, 2) && open(i) && (anchor < 0 || dist(i, mid) < dist(anchor, mid))) anchor = i;
      if (anchor < 0 || spread(anchor) < P.minApart) continue;
      // вход: где кратчайший путь от старта пересекает границу квартала
      const path = tracePath(dStart, w, anchor);
      const out = path.findIndex((i) => !inRect(i, r));
      if (out < 1) continue;
      const lamp = path[out];
      if (!open(lamp)) continue;
      const inside: number[] = [];
      for (let tries = 300; tries > 0 && inside.length < D.loot.length; tries--) {
        const i = rng.int(r.y + 1, r.y + r.h - 2) * w + rng.int(r.x + 1, r.x + r.w - 2);
        if (open(i) && [anchor, ...inside].every((o) => dist(i, o) >= D.lootApart)) inside.push(i);
      }
      for (const i of [lamp, ...inside]) used[i] = 1;
      return add(
        'dark',
        anchor,
        { cx: r.x, cy: r.y, w: r.w, h: r.h },
        [],
        path[Math.min(path.length - 1, out + 2)],
        { spots: [at(lamp), at(anchor)], loot: lootAt(D.loot, inside) },
      );
    }
    return false;
  };

  /** Клетка 2×2 с припасами за решёткой и 2–3 предохранителя в округе */
  const vault = (): boolean => {
    const V = P.vault;
    const i = pick((q) => {
      for (let dy = -2; dy <= 3; dy++) for (let dx = -2; dx <= 3; dx++) if (!open(q + dy * w + dx)) return false;
      return true;
    });
    if (i < 0) return false;
    const n0 = marks.length;
    const cage = [i, i + 1, i + w, i + w + 1];
    for (const j of cage) body(j, true);
    const fuses: number[] = [];
    const want = rng.int(V.fuses[0], V.fuses[1]);
    const reach = V.fuseDist[1];
    for (let tries = 120; tries > 0 && fuses.length < want; tries--) {
      const x = cx(i) + rng.int(-reach, reach);
      const y = cy(i) + rng.int(-reach, reach);
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const j = y * w + x;
      const d = dist(j, i);
      if (d < V.fuseDist[0] || d > reach || Math.abs(dStart[j] - dStart[i]) > 2 * reach) continue;
      if (fuses.some((o) => dist(o, j) < V.fuseApart) || !body(j)) continue;
      fuses.push(j);
    }
    if (fuses.length < V.fuses[0]) return (rollback(n0), false);
    return add('vault', i, bounds([...cage, ...fuses]), [...cage, ...fuses], approachOf(i), {
      cells: cage.map(cell),
      spots: fuses.map(at),
      loot: lootAt(V.loot, cage),
    });
  };

  /** Небольшой дом с припасами: все проёмы в его стенах — двери, которые захлопнутся */
  const ambush = (): boolean => {
    const A = P.ambush;
    for (const r of shuffle(rng, c.houses.slice())) {
      if (Math.min(r.w, r.h) < A.minSide || r.w * r.h > A.maxArea || inRect(c.start, r) || inRect(c.key, r)) continue;
      const doors: number[] = [];
      const inner: number[] = [];
      let bad = false;
      for (let y = r.y; y < r.y + r.h; y++)
        for (let x = r.x; x < r.x + r.w; x++) {
          const i = y * w + x;
          if (solid[i]) continue;
          if (!inRect(i, r, 1)) {
            doors.push(i);
            bad ||= !open(i);
          } else if (inRect(i, r, 2) && open(i)) inner.push(i);
        }
      if (bad || doors.length < 1 || doors.length > A.maxDoors || inner.length < 12) continue;
      const mid = (r.y + (r.h >> 1)) * w + r.x + (r.w >> 1);
      inner.sort((p, q) => dist(p, mid) - dist(q, mid) || p - q);
      const center = inner[0];
      if (!apart(center)) continue;
      const path = tracePath(dStart, w, center);
      const out = path.findIndex((i) => !inRect(i, r));
      if (out < 1) continue;
      const loot = [center];
      for (const i of inner) if (loot.length < A.loot.length && loot.every((o) => dist(o, i) >= 2)) loot.push(i);
      const spots = shuffle(
        rng,
        inner.filter((i) => !loot.includes(i)),
      ).slice(0, A.packMax + 3);
      for (const i of [...doors, ...loot]) used[i] = 1;
      return add(
        'ambush',
        center,
        { cx: r.x, cy: r.y, w: r.w, h: r.h },
        [],
        path[Math.min(path.length - 1, out + 2)],
        { cells: doors.map(cell), spots: spots.map(at), loot: lootAt(A.loot, loot) },
      );
    }
    return false;
  };

  /** Усиленный толстяк на подходе к ключу: стоит на маршруте, но медленный — можно обойти */
  const warden = (): boolean => {
    const [lo, hi] = P.warden.keyDist;
    const posts = toKey.filter((i) => c.dKey[i] >= lo && c.dKey[i] <= hi && open(i) && clear(i, 1) && apart(i));
    if (!posts.length) return false;
    const i = rng.pick(posts);
    return add('warden', i, bounds([i], 1), [], approachOf(i, 6), {});
  };

  /** Зомби с посылкой: стоит на улице подальше от старта */
  const courier = (): boolean => {
    const i = pick((q) => !c.indoor[q] && clear(q, 1) && dist(q, c.start) >= P.courier.minStartDist);
    return i >= 0 && add('courier', i, bounds([i], 1), [], approachOf(i, 8), {});
  };

  /** Одно тело у стены, по возможности у маршрута */
  const single = (kind: PoiKind, ok: (i: number) => boolean, fallback: (i: number) => boolean): boolean => {
    for (const test of [ok, fallback])
      for (let tries = 4; tries > 0; tries--) {
        const i = pick(test);
        if (i < 0) break;
        if (body(i)) return add(kind, i, bounds([i], 1), [i], approachOf(i, 3), {});
      }
    return false;
  };
  const roulette = (): boolean =>
    single(
      'roulette',
      (i) => byWall(i) && !c.indoor[i] && !!route[i],
      (i) => byWall(i),
    );
  const nest = (): boolean => {
    const indoors = rng.chance(P.nest.indoorChance);
    return single(
      'nest',
      (i) => clear(i, 1) && !!c.indoor[i] === indoors,
      (i) => clear(i, 1),
    );
  };

  /** Кучка бочек у стены рядом с маршрутом */
  const barrels = (): boolean => {
    for (const test of [(i: number) => byWall(i) && !!route[i] && !c.indoor[i], byWall]) {
      const i = pick(test);
      if (i < 0) continue;
      const n0 = marks.length;
      if (!body(i)) continue;
      const cells = [i];
      const want = rng.int(P.barrels.count[0], P.barrels.count[1]);
      const near = shuffle(rng, [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1, 2, -2, 2 * w, -2 * w]);
      for (const d of near) if (cells.length < want && body(i + d)) cells.push(i + d);
      if (cells.length < P.barrels.count[0]) {
        rollback(n0);
        continue;
      }
      return add('barrels', i, bounds(cells, 1), cells, approachOf(i, 5), { spots: cells.map(at) });
    }
    return false;
  };

  /** Лужа из нескольких кругов на улице; рядом — точки, откуда выйдут плевуны */
  const slime = (): boolean => {
    const S = P.slime;
    let i = pick((q) => !c.indoor[q] && !!route[q] && clear(q, 1));
    if (i < 0) i = pick((q) => !c.indoor[q] && clear(q, 1));
    if (i < 0) return false;
    const o = at(i);
    const blobs = [{ ...o, r: S.r[1] }];
    for (let n = rng.int(S.blobs[0], S.blobs[1]) - 1; n > 0; n--)
      blobs.push({
        x: o.x + Math.round((rng.next() * 2 - 1) * S.spread),
        y: o.y + Math.round((rng.next() * 2 - 1) * S.spread),
        r: rng.int(S.r[0], S.r[1]),
      });
    const spots: number[] = [];
    for (let tries = 200; tries > 0 && spots.length < S.spittersMax; tries--) {
      const x = cx(i) + rng.int(-S.spitterDist[1], S.spitterDist[1]);
      const y = cy(i) + rng.int(-S.spitterDist[1], S.spitterDist[1]);
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const j = y * w + x;
      const d = dist(i, j);
      if (d < S.spitterDist[0] || d > S.spitterDist[1] || !open(j) || Math.abs(dStart[j] - dStart[i]) > 2 * d) continue;
      if (spots.every((q) => dist(q, j) >= 3)) spots.push(j);
    }
    const pad = Math.ceil((S.spread + S.r[1]) / CELL);
    return add('slime', i, bounds([i], pad), [], approachOf(i, 6), { blobs, spots: spots.map(at) });
  };

  const PLACE: Record<PoiKind, () => boolean> = {
    shortcut,
    mines,
    siren,
    dark,
    vault,
    ambush,
    warden,
    courier,
    roulette,
    nest,
    slime,
    barrels,
  };

  // ------------------------------------------------------------------ набор города

  const { required, banned, count: kindCount } = poiKindsFor(c.seed, c.level, rng);
  const from = P.fromLevel as Record<PoiKind, number>;
  const cap = P.maxPerCity as Record<PoiKind, number>;
  const others = shuffle(
    rng,
    POI_KINDS.filter((k) => c.level >= from[k] && k !== banned && k !== required),
  );
  const chosen = new Set<PoiKind>([required, ...others.slice(0, kindCount - 1)]);
  const spare = others.slice(kindCount - 1);
  const N = P.count;
  const total = clamp(N.base + Math.floor((c.level - 1) / N.levelsPerExtra) + rng.int(0, N.jitter), N.min, N.max);
  const placed = new Map<PoiKind, number>();
  const tryKind = (k: PoiKind): boolean => {
    if ((placed.get(k) ?? 0) >= cap[k] || pois.length >= N.max || !PLACE[k]()) return false;
    placed.set(k, (placed.get(k) ?? 0) + 1);
    return true;
  };
  // по одному каждого выбранного вида в порядке POI_KINDS; не встал — берём запасной вид
  for (const k of POI_KINDS) if (chosen.has(k)) tryKind(k);
  for (const k of spare) if (placed.size < kindCount) tryKind(k);
  // добор до нужного числа: повторы видов, которым можно быть в городе не один раз
  for (let more = true; more && pois.length < total; ) {
    more = false;
    for (const k of shuffle(rng, [...placed.keys()])) if (pois.length < total && tryKind(k)) more = true;
  }
  for (const k of spare) if (pois.length < N.min) tryKind(k);
  if (pois.length < N.min || placed.size < P.kinds.min || !placed.has(required)) return null;
  return pois;
}
