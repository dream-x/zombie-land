import { CELL } from '../core/config';
import { isSolidAt, isSolidCell } from './collision';
import type { Arena, Flow, World } from './types';

export const UNREACHED = 32767;
let queue = new Int32Array(0);

export function createFlow(arena: Arena): Flow {
  const n = arena.w * arena.h;
  return { revision: 0, dist: new Int16Array(n).fill(UNREACHED), cell: -1, wide: new Int16Array(n).fill(UNREACHED), wideCell: -1 };
}

const cellOf = (v: number, max: number): number => Math.max(0, Math.min(max - 1, Math.floor(v / CELL)));

/** Расстояния в клетках до игрока в обход стен; пересчёт только когда игрок сменил клетку */
export function updateFlow(world: World): void {
  const { arena, player, flow } = world;
  const w = arena.w;
  const start = cellOf(player.y, arena.h) * w + cellOf(player.x, w);
  if (start === flow.cell) return;
  flow.revision++;
  flow.cell = start;
  flow.wideCell = -1;
  const dist = flow.dist;
  dist.fill(UNREACHED);
  if (queue.length < dist.length) queue = new Int32Array(dist.length);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    const d = dist[i] + 1;
    // границы арены — стены, так что соседи по ±1 и ±w не выходят за массив и не заворачивают строку
    if (x > 0 && !arena.solid[i - 1] && dist[i - 1] > d) { dist[i - 1] = d; queue[tail++] = i - 1; }
    if (x < w - 1 && !arena.solid[i + 1] && dist[i + 1] > d) { dist[i + 1] = d; queue[tail++] = i + 1; }
    if (i >= w && !arena.solid[i - w] && dist[i - w] > d) { dist[i - w] = d; queue[tail++] = i - w; }
    if (i + w < dist.length && !arena.solid[i + w] && dist[i + w] > d) { dist[i + w] = d; queue[tail++] = i + w; }
  }
}

/** Тело шире клетки не пролезает в щель в 1 клетку: ему нужно своё поле */
export const isWide = (r: number): boolean => r * 2 > CELL;

/** Квадрат 2×2 клетки с левым верхним углом (ax, ay) свободен целиком */
function fits(arena: Arena, ax: number, ay: number): boolean {
  if (ax < 0 || ay < 0 || ax >= arena.w - 1 || ay >= arena.h - 1) return false;
  const i = ay * arena.w + ax;
  const s = arena.solid;
  return (s[i] | s[i + 1] | s[i + arena.w] | s[i + arena.w + 1]) === 0;
}

/**
 * Поле для крупных тел: шаги между свободными квадратами 2×2 (та же проходимость, что у fatFlood генератора).
 * Старт — квадраты, ближайшие к игроку по обычному полю: обычно те, что накрывают его клетку.
 */
function updateWideFlow(world: World): void {
  const { arena, flow } = world;
  flow.wideCell = flow.cell;
  const { w, h } = arena;
  const dist = flow.dist;
  const wide = flow.wide;
  wide.fill(UNREACHED);
  let near = UNREACHED;
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1 && near === UNREACHED) return;
    for (let ay = 0; ay < h - 1; ay++)
      for (let ax = 0; ax < w - 1; ax++) {
        if (!fits(arena, ax, ay)) continue;
        const i = ay * w + ax;
        const m = Math.min(dist[i], dist[i + 1], dist[i + w], dist[i + w + 1]);
        if (pass === 0) near = Math.min(near, m);
        else if (m === near) wide[i] = 0;
      }
  }
  let head = 0;
  let tail = 0;
  for (let i = 0; i < wide.length; i++) if (wide[i] === 0) queue[tail++] = i;
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    const y = (i - x) / w;
    const d = wide[i] + 1;
    if (wide[i - 1] > d && fits(arena, x - 1, y)) { wide[i - 1] = d; queue[tail++] = i - 1; }
    if (wide[i + 1] > d && fits(arena, x + 1, y)) { wide[i + 1] = d; queue[tail++] = i + 1; }
    if (wide[i - w] > d && fits(arena, x, y - 1)) { wide[i - w] = d; queue[tail++] = i - w; }
    if (wide[i + w] > d && fits(arena, x, y + 1)) { wide[i + w] = d; queue[tail++] = i + w; }
  }
}

/**
 * flowDir для тела шире клетки: цель — центр соседнего квадрата 2×2 (узел сетки) с меньшим расстоянием.
 * Между центрами соседних свободных квадратов круг радиуса < CELL проходит, не задевая стен.
 */
export function flowDirWide(world: World, x: number, y: number, out: { x: number; y: number }): boolean {
  const { arena, flow } = world;
  if (flow.wideCell !== flow.cell) updateWideFlow(world);
  const w = arena.w;
  const ax = Math.round(x / CELL) - 1;
  const ay = Math.round(y / CELL) - 1;
  // у выпуклого угла ближайший квадрат может быть занят: тогда годится любой достижимый сосед
  const here = fits(arena, ax, ay);
  let best = here ? flow.wide[ay * w + ax] : UNREACHED;
  let bx = 0;
  let by = 0;
  for (let oy = -1; oy <= 1; oy++)
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oy === 0) continue;
      const nx = ax + ox;
      const ny = ay + oy;
      if (!fits(arena, nx, ny)) continue;
      if (here && ox !== 0 && oy !== 0 && !(fits(arena, nx, ay) && fits(arena, ax, ny))) continue;
      const d = flow.wide[ny * w + nx];
      if (d < best) {
        best = d;
        bx = ox;
        by = oy;
      }
    }
  if (bx === 0 && by === 0) return false;
  const tx = (ax + bx + 1) * CELL - x;
  const ty = (ay + by + 1) * CELL - y;
  const len = Math.sqrt(tx * tx + ty * ty);
  if (len < 1e-6) return false;
  out.x = tx / len;
  out.y = ty / len;
  return true;
}

/**
 * Два луча по краям круга радиуса r: прямой путь свободен, если оба не задевают стену.
 * У тела шире клетки между краями помещается целая клетка — ему добавляется луч по центру.
 */
export function hasLineOfSight(arena: Arena, x0: number, y0: number, x1: number, y1: number, r: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1e-6) return true;
  const nx = (-dy / d) * r;
  const ny = (dx / d) * r;
  const n = Math.ceil(d / (CELL / 2));
  const wide = isWide(r);
  for (let i = 1; i < n; i++) {
    const px = x0 + (dx * i) / n;
    const py = y0 + (dy * i) / n;
    if (isSolidAt(arena, px + nx, py + ny) || isSolidAt(arena, px - nx, py - ny)) return false;
    if (wide && isSolidAt(arena, px, py)) return false;
  }
  return true;
}

/**
 * Куда идти из точки (x, y), чтобы обойти стены: центр соседней клетки с меньшим расстоянием.
 * Пишет единичный вектор в out; false — пути нет (стоим в стене или отрезаны), идти напрямую.
 */
export function flowDir(world: World, x: number, y: number, out: { x: number; y: number }): boolean {
  const { arena, flow } = world;
  const cx = cellOf(x, arena.w);
  const cy = cellOf(y, arena.h);
  let best = flow.dist[cy * arena.w + cx];
  if (best === UNREACHED) return false;
  let bx = 0;
  let by = 0;
  for (let oy = -1; oy <= 1; oy++)
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oy === 0) continue;
      const nx = cx + ox;
      const ny = cy + oy;
      if (isSolidCell(arena, nx, ny)) continue;
      // по диагонали — только если угол не срезается
      if (ox !== 0 && oy !== 0 && (isSolidCell(arena, nx, cy) || isSolidCell(arena, cx, ny))) continue;
      const d = flow.dist[ny * arena.w + nx];
      if (d < best) {
        best = d;
        bx = ox;
        by = oy;
      }
    }
  if (bx === 0 && by === 0) return false;
  const tx = (cx + bx + 0.5) * CELL - x;
  const ty = (cy + by + 0.5) * CELL - y;
  const len = Math.sqrt(tx * tx + ty * ty);
  if (len < 1e-6) return false;
  out.x = tx / len;
  out.y = ty / len;
  return true;
}

/**
 * Куда бежать из точки (x, y), чтобы оказаться от игрока дальше по ходьбе: центр соседней клетки с большим расстоянием.
 * false — бежать некуда (тупик): загнан в угол.
 */
export function fleeDir(world: World, x: number, y: number, out: { x: number; y: number }): boolean {
  const { arena, flow } = world;
  const cx = cellOf(x, arena.w);
  const cy = cellOf(y, arena.h);
  let best = flow.dist[cy * arena.w + cx];
  if (best === UNREACHED) return false;
  let bx = 0;
  let by = 0;
  for (let oy = -1; oy <= 1; oy++)
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oy === 0) continue;
      const nx = cx + ox;
      const ny = cy + oy;
      if (isSolidCell(arena, nx, ny)) continue;
      if (ox !== 0 && oy !== 0 && (isSolidCell(arena, nx, cy) || isSolidCell(arena, cx, ny))) continue;
      const d = flow.dist[ny * arena.w + nx];
      if (d !== UNREACHED && d > best) {
        best = d;
        bx = ox;
        by = oy;
      }
    }
  if (bx === 0 && by === 0) return false;
  const tx = (cx + bx + 0.5) * CELL - x;
  const ty = (cy + by + 0.5) * CELL - y;
  const len = Math.sqrt(tx * tx + ty * ty);
  if (len < 1e-6) return false;
  out.x = tx / len;
  out.y = ty / len;
  return true;
}
