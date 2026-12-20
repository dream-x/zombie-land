import { createRng, type Rng } from '../../core/rng';
import tuning from '../../data/tuning/arena.json';
import { createArena } from '../collision';
import { mixSeed, sealUnreachable } from './grid';
import { LAYOUTS, arenaSize, fill, isFreeRect, type ArchKey } from './layouts';

/** Геном — сетка стен. parent — архетип, давший большую часть стен; mate — второй родитель гибрида */
export interface Genome {
  w: number;
  h: number;
  solid: Uint8Array;
  parent: ArchKey;
  mate: ArchKey | null;
  variant: string;
  /** исходная раскладка архетипа-родителя: по ней меряется, насколько особь ещё узнаваема */
  origin: Uint8Array;
}

export interface Metrics {
  /** доля свободных клеток, вокруг которых пусто в квадрате 5×5 */
  open: number;
  /** узкие проходы шириной 2–3 клетки */
  chokes: number;
  /** средняя длина луча видимости, клетки */
  sight: number;
  /** острова стен: вокруг каждого можно обежать */
  loops: number;
  /** горлышки-мосты: за ними область с единственным выходом */
  traps: number;
  /** самый длинный кратчайший путь по арене / (w + h) */
  route: number;
  /** узнаваемость архетипа: общие со своей исходной раскладкой клетки стен / все клетки стен обеих */
  identity: number;
  /** 1 — архетип не как на прошлом уровне, 0.5 — прошлый подмешан в гибрид, 0 — тот же */
  novelty: number;
}

export interface Scored {
  genome: Genome;
  metrics: Metrics;
  fitness: number;
}

export interface Evolution {
  focus: ArchKey;
  /** лучшие особи архетипа уровня, по убыванию приспособленности */
  ranked: Scored[];
  /** лучшая особь архетипа уровня в начальной популяции — «до эволюции» */
  initial: Scored;
  /** лучшая приспособленность популяции по поколениям; [0] — начальная */
  history: number[];
  evaluations: number;
}

interface Goal {
  early: number;
  late: number;
  tol: number;
  weight: number;
  atLeast?: boolean;
}

const E = tuning.evolve;
const GOALS = E.targets as Record<keyof Metrics, Goal>;
const KEYS = Object.keys(GOALS) as (keyof Metrics)[];
const ARCHETYPES = Object.keys(LAYOUTS) as ArchKey[];
const OPS = Object.keys(E.mutations) as (keyof typeof E.mutations)[];
const OPS_TOTAL = OPS.reduce((s, k) => s + E.mutations[k], 0);

/** Верхняя граница числа оценок на один уровень — бюджет эволюции */
export const EVAL_BUDGET = E.population * 3 + E.generations * E.population;

// рабочие буферы: оценка зовётся сотни раз за уровень, память не выделяем
let size = 0;
let PASS = new Uint8Array(0);
let WALL = new Uint8Array(0);
let NARROW = new Uint8Array(0);
let LAB = new Int32Array(0);
let LAB2 = new Int32Array(0);
let Q = new Int32Array(0);
let D = new Int16Array(0);

function ensure(n: number): void {
  if (size >= n) return;
  size = n;
  PASS = new Uint8Array(n);
  WALL = new Uint8Array(n);
  NARROW = new Uint8Array(n);
  LAB = new Int32Array(n);
  LAB2 = new Int32Array(n);
  Q = new Int32Array(n);
  D = new Int16Array(n);
}

const NB = new Int32Array(8);

/** Заливка по ненулевым клеткам src (рамка в src всегда 0); клетки области остаются в Q[0..count) */
function label(src: Uint8Array, lab: Int32Array, w: number, start: number, id: number, diag: boolean): number {
  NB.set([-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1]);
  const dirs = diag ? 8 : 4;
  let head = 0;
  let tail = 0;
  Q[tail++] = start;
  lab[start] = id;
  while (head < tail) {
    const c = Q[head++];
    for (let k = 0; k < dirs; k++) {
      const n = c + NB[k];
      if (src[n] && !lab[n]) {
        lab[n] = id;
        Q[tail++] = n;
      }
    }
  }
  return tail;
}

/** Поиск в ширину по PASS: самая дальняя клетка и расстояние до неё */
function farthest(w: number, n: number, start: number): { cell: number; dist: number } {
  NB.set([-1, 1, -w, w]);
  D.fill(-1, 0, n);
  let head = 0;
  let tail = 0;
  Q[tail++] = start;
  D[start] = 0;
  let c = start;
  while (head < tail) {
    c = Q[head++];
    for (let k = 0; k < 4; k++) {
      const m = c + NB[k];
      if (PASS[m] && D[m] < 0) {
        D[m] = D[c] + 1;
        Q[tail++] = m;
      }
    }
  }
  return { cell: c, dist: D[c] };
}

/** Метрики формы арены; рамка считается стеной (проём выхода тоже) */
function measure(solid: Uint8Array, w: number, h: number): Omit<Metrics, 'novelty' | 'identity'> {
  const n = w * h;
  ensure(n);
  PASS.fill(0, 0, n);
  WALL.fill(0, 0, n);
  NARROW.fill(0, 0, n);
  D.fill(0, 0, n);
  let free = 0;
  let first = -1;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (solid[i]) WALL[i] = 1;
      else {
        PASS[i] = 1;
        free++;
        if (first < 0) first = i;
      }
    }
  if (!free) return { open: 0, chokes: 0, sight: 0, loops: 0, traps: 0, route: 0 };

  // открытость: расстояние Чебышёва до ближайшей стены в два прохода
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (PASS[i]) D[i] = 1 + Math.min(D[i - 1], D[i - w], D[i - w - 1], D[i - w + 1]);
    }
  let openCells = 0;
  for (let y = h - 2; y > 0; y--)
    for (let x = w - 2; x > 0; x--) {
      const i = y * w + x;
      if (!PASS[i]) continue;
      D[i] = Math.min(D[i], 1 + Math.min(D[i + 1], D[i + w], D[i + w + 1], D[i + w - 1]));
      if (D[i] >= 3) openCells++;
    }

  // горлышки: клетки в свободном отрезке длиной ≤ 3 по строке или по столбцу, склеенные в группы
  for (let y = 1; y < h - 1; y++)
    for (let x = 1, run = 0; x < w; x++) {
      const i = y * w + x;
      if (PASS[i]) run++;
      else {
        if (run > 0 && run <= 3) for (let k = 1; k <= run; k++) NARROW[i - k] = 1;
        run = 0;
      }
    }
  for (let x = 1; x < w - 1; x++)
    for (let y = 1, run = 0; y < h; y++) {
      const i = y * w + x;
      if (PASS[i]) run++;
      else {
        if (run > 0 && run <= 3) for (let k = 1; k <= run; k++) NARROW[i - k * w] = 1;
        run = 0;
      }
    }
  LAB.fill(0, 0, n);
  let chokes = 0;
  for (let i = w; i < n - w; i++) if (NARROW[i] && !LAB[i]) label(NARROW, LAB, w, i, ++chokes, false);

  // ловушки: перекрываем горлышко — если арена распалась, за ним область с одним выходом
  let traps = 0;
  for (let id = 1; id <= Math.min(chokes, E.maxTrapChecks); id++) {
    let blocked = 0;
    let from = -1;
    for (let i = w; i < n - w; i++) {
      if (LAB[i] === id) {
        PASS[i] = 0;
        blocked++;
      } else if (from < 0 && PASS[i]) from = i;
    }
    if (from >= 0) {
      LAB2.fill(0, 0, n);
      if (label(PASS, LAB2, w, from, 1, false) < free - blocked) traps++;
    }
    for (let i = w; i < n - w; i++) if (LAB[i] === id) PASS[i] = 1;
  }

  // петли: острова стен, не приросшие к рамке
  LAB.fill(0, 0, n);
  let loops = 0;
  for (let i = w; i < n - w; i++) {
    if (!WALL[i] || LAB[i]) continue;
    const count = label(WALL, LAB, w, i, 1, true);
    let attached = false;
    for (let k = 0; k < count && !attached; k++) {
      const x = Q[k] % w;
      const y = (Q[k] - x) / w;
      attached = x === 1 || y === 1 || x === w - 2 || y === h - 2;
    }
    if (!attached) loops++;
  }

  // видимость: лучи в 8 сторон из равномерной выборки свободных клеток
  const dirs = [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1];
  const step = Math.max(1, Math.floor(free / E.sightSamples));
  let rays = 0;
  let sum = 0;
  for (let i = first, k = 0; i < n - w; i++) {
    if (!PASS[i] || k++ % step) continue;
    for (const d of dirs) {
      for (let c = i + d; PASS[c]; c += d) sum++;
      rays++;
    }
  }

  const a = farthest(w, n, first);
  const route = farthest(w, n, a.cell).dist / (w + h);
  return { open: openCells / free, chokes, sight: sum / rays, loops, traps, route };
}

/** Взвешенная близость метрик к целям уровня: 1 — всё в цель, 0 — всё мимо */
export function fitnessOf(m: Metrics, level: number): number {
  const t = Math.max(0, Math.min(1, (level - 1) / (E.lateLevel - 1)));
  let sum = 0;
  let weights = 0;
  for (const k of KEYS) {
    const g = GOALS[k];
    const goal = g.early + (g.late - g.early) * t;
    const miss = g.atLeast && m[k] >= goal ? 0 : Math.abs(m[k] - goal);
    sum += g.weight * (1 - Math.min(1, miss / g.tol));
    weights += g.weight;
  }
  return sum / weights;
}

function identityOf(g: Genome): number {
  let both = 0;
  let any = 0;
  for (let y = 1; y < g.h - 1; y++)
    for (let i = y * g.w + 1; i < (y + 1) * g.w - 1; i++) {
      both += g.solid[i] & g.origin[i];
      any += g.solid[i] | g.origin[i];
    }
  return any ? both / any : 1;
}

// ---------- операторы ----------

const clone = (g: Genome): Genome => ({ ...g, solid: g.solid.slice() });
const interior = (g: Genome, x: number, y: number): boolean => x >= 1 && y >= 1 && x < g.w - 1 && y < g.h - 1;

function randomWall(g: Genome, rng: Rng): number {
  const cells: number[] = [];
  for (let y = 1; y < g.h - 1; y++) for (let x = 1; x < g.w - 1; x++) if (g.solid[y * g.w + x]) cells.push(y * g.w + x);
  return cells.length ? rng.pick(cells) : -1;
}

/** Кусок стены целиком (8 соседей, без рамки) или null, если он больше cap клеток */
function component(g: Genome, start: number, cap: number): number[] | null {
  const seen = new Set([start]);
  const cells = [start];
  for (let k = 0; k < cells.length; k++) {
    const x = cells[k] % g.w;
    const y = (cells[k] - x) / g.w;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const i = (y + dy) * g.w + x + dx;
        if (!interior(g, x + dx, y + dy) || !g.solid[i] || seen.has(i)) continue;
        if (cells.length >= cap) return null;
        seen.add(i);
        cells.push(i);
      }
  }
  return cells;
}

function addBlock(g: Genome, rng: Rng): boolean {
  for (let tries = 10; tries > 0; tries--) {
    const [bw, bh] = rng.pick(E.blocks);
    const x = rng.int(3, Math.max(3, g.w - 3 - bw));
    const y = rng.int(3, Math.max(3, g.h - 3 - bh));
    if (!isFreeRect(g, x - 2, y - 2, bw + 4, bh + 4)) continue;
    fill(g, x, y, bw, bh);
    return true;
  }
  return false;
}

/** Толщина стены через клетку вдоль оси step; 0 — стена приросла к рамке */
function thickness(g: Genome, i: number, step: number): { from: number; len: number } {
  const edge = (c: number): boolean => {
    const x = c % g.w;
    return !interior(g, x, (c - x) / g.w);
  };
  let from = i;
  let to = i;
  while (!edge(from) && g.solid[from - step]) from -= step;
  while (!edge(to) && g.solid[to + step]) to += step;
  return { from, len: edge(from) || edge(to) ? 0 : (to - from) / step + 1 };
}

/** Проём 2–3 клетки в тонкой стене, насквозь через её толщину */
function door(g: Genome, rng: Rng, at = -1): boolean {
  for (let tries = at >= 0 ? 1 : 12; tries > 0; tries--) {
    const i = at >= 0 ? at : randomWall(g, rng);
    if (i < 0) return false;
    const dw = rng.int(tuning.layouts.door.min, tuning.layouts.door.max);
    const v = thickness(g, i, g.w);
    const hz = thickness(g, i, 1);
    // стена идёт вдоль той оси, по которой она длиннее; режем поперёк
    const along =
      v.len > 0 && v.len <= 3 && (hz.len === 0 || hz.len >= v.len) ? 1 : hz.len > 0 && hz.len <= 3 ? g.w : 0;
    if (!along) continue;
    const across = along === 1 ? g.w : 1;
    let cut = 0;
    for (let k = 0; k < dw; k++) {
      const c = i + k * along;
      if (!g.solid[c]) break;
      const t = thickness(g, c, across);
      if (t.len === 0 || t.len > 3) break;
      for (let j = 0; j < t.len; j++) g.solid[t.from + j * across] = 0;
      cut++;
    }
    if (cut >= 2) return true;
  }
  return false;
}

/** Мелкий блок убирается целиком; в большой стене вместо этого пробивается проём */
function removeBlock(g: Genome, rng: Rng): boolean {
  const i = randomWall(g, rng);
  if (i < 0) return false;
  const cells = component(g, i, E.removeMaxCells);
  if (!cells) return door(g, rng, i);
  for (const c of cells) g.solid[c] = 0;
  return true;
}

function shiftBlock(g: Genome, rng: Rng): boolean {
  const i = randomWall(g, rng);
  const cells = i < 0 ? null : component(g, i, E.shiftMaxCells);
  if (!cells) return false;
  const d = rng.int(1, E.shiftMax) * (rng.chance(0.5) ? 1 : -1);
  const dx = rng.chance(0.5) ? d : 0;
  const dy = dx ? 0 : d;
  let x0 = g.w;
  let y0 = g.h;
  let x1 = 0;
  let y1 = 0;
  for (const c of cells) {
    const x = c % g.w;
    const y = (c - x) / g.w;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    g.solid[c] = 0;
  }
  const ok = isFreeRect(g, x0 + dx - 2, y0 + dy - 2, x1 - x0 + 5, y1 - y0 + 5);
  const move = ok ? dy * g.w + dx : 0;
  for (const c of cells) g.solid[c + move] = 1;
  return ok;
}

/** Одна половина арены отражается на другую */
function mirror(g: Genome, rng: Rng): boolean {
  const { w, h, solid } = g;
  const first = rng.chance(0.5);
  if (rng.chance(0.5)) {
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w >> 1; x++) {
        const src = first ? x : w - 1 - x;
        solid[y * w + (w - 1 - src)] = solid[y * w + src];
      }
  } else {
    for (let y = 1; y < h >> 1; y++) {
      const src = first ? y : h - 1 - y;
      for (let x = 1; x < w - 1; x++) solid[(h - 1 - src) * w + x] = solid[src * w + x];
    }
  }
  return true;
}

const MUTATE = { add: addBlock, remove: removeBlock, shift: shiftBlock, door, mirror };

function mutate(g: Genome, rng: Rng): boolean {
  for (let tries = 4; tries > 0; tries--) {
    let roll = rng.next() * OPS_TOTAL;
    let op = OPS[0];
    for (const k of OPS) {
      op = k;
      roll -= E.mutations[k];
      if (roll < 0) break;
    }
    if (MUTATE[op](g, rng)) return true;
  }
  return false;
}

/** Большая часть арены — от a, полоса у одного из краёв — от b. Шов чинит общий ремонт. */
function crossover(a: Genome, b: Genome, rng: Rng): Genome {
  const child = clone(a);
  const vertical = rng.chance(E.seamVertical);
  const len = vertical ? a.w : a.h;
  const cut = Math.round(len * (E.seam[0] + rng.next() * (E.seam[1] - E.seam[0])));
  const head = rng.chance(0.5);
  for (let y = 1; y < a.h - 1; y++)
    for (let x = 1; x < a.w - 1; x++) {
      const p = vertical ? x : y;
      if (head ? p < cut : p >= len - cut) child.solid[y * a.w + x] = b.solid[y * a.w + x];
    }
  if (b.parent !== a.parent) child.mate = b.parent;
  return child;
}

// ---------- эволюция ----------

/**
 * Эволюция раскладки стен уровня. Архетип уровня (focus) выбирается сидом и не повторяет прошлый;
 * половина начальной популяции — его раскладки, остальные архетипы дают гены гибридам.
 * null — не сложилась ни одна особь архетипа уровня.
 */
export function evolveLayout(seed: number, level: number, prev?: string): Evolution | null {
  const rng = createRng(mixSeed(seed, level, 0x45564f));
  const { w, h } = arenaSize(rng, level);
  const focus = rng.pick(ARCHETYPES.filter((k) => k !== prev));
  const others = ARCHETYPES.filter((k) => k !== focus);
  let evaluations = 0;

  /** ремонт + оценка; null — особь неремонтируема */
  const score = (genome: Genome): Scored | null => {
    evaluations++;
    const { free, filled } = sealUnreachable(genome.solid, w, h);
    if (free < tuning.limits.minFreeFrac * w * h || filled > E.maxRepairFrac * free) return null;
    const novelty = genome.parent === prev ? 0 : genome.mate === prev ? 0.5 : 1;
    const metrics = { ...measure(genome.solid, w, h), identity: identityOf(genome), novelty };
    return { genome, metrics, fitness: fitnessOf(metrics, level) };
  };
  const byFitness = (a: Scored, b: Scored): number => b.fitness - a.fitness;

  let pop: Scored[] = [];
  for (let slot = 0, sub = 1; slot < E.population; slot++)
    for (let tries = 3; tries > 0; tries--) {
      const parent = slot < E.population * E.focusShare ? focus : others[slot % others.length];
      const arena = createArena(w, h);
      const variant = LAYOUTS[parent](arena, createRng(mixSeed(seed, level, 0x1000 + sub++)));
      const s = score({ w, h, solid: arena.solid, parent, mate: null, variant, origin: arena.solid.slice() });
      if (!s) continue;
      pop.push(s);
      break;
    }
  pop.sort(byFitness);
  const initial = pop.find((s) => s.genome.parent === focus);
  if (!initial || pop.length < E.tournament) return null;
  const history = [pop[0].fitness];

  const tournament = (): Scored => {
    let best = rng.pick(pop);
    for (let k = 1; k < E.tournament; k++) {
      const s = rng.pick(pop);
      if (s.fitness > best.fitness) best = s;
    }
    return best;
  };

  for (let gen = 0; gen < E.generations; gen++) {
    // элита: лучшие особи и обязательно лучшая особь архетипа уровня
    const next = pop.slice(0, E.elites);
    const champion = pop.find((s) => s.genome.parent === focus)!;
    if (!next.includes(champion)) next.push(champion);
    while (next.length < E.population) {
      const a = tournament();
      const b = rng.chance(E.crossover) ? tournament() : a;
      const child = b !== a ? crossover(a.genome, b.genome, rng) : clone(a.genome);
      let changed = b !== a;
      if (!changed || rng.chance(E.mutation))
        for (let k = rng.chance(E.secondMutation) ? 2 : 1; k > 0; k--) if (mutate(child, rng)) changed = true;
      // неремонтируемый потомок отбрасывается — место занимает родитель
      next.push((changed ? score(child) : null) ?? a);
    }
    pop = next.sort(byFitness);
    history.push(pop[0].fitness);
  }

  const ranked = pop.filter((s, i) => s.genome.parent === focus && pop.indexOf(s) === i).slice(0, E.candidates);
  return { focus, ranked, initial, history, evaluations };
}
