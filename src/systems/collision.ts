import { CELL } from '../core/config';
import type { Arena } from './types';

export function createArena(w: number, h: number): Arena {
  const arena: Arena = { w, h, solid: new Uint8Array(w * h) };
  for (let x = 0; x < w; x++) {
    arena.solid[x] = 1;
    arena.solid[(h - 1) * w + x] = 1;
  }
  for (let y = 0; y < h; y++) {
    arena.solid[y * w] = 1;
    arena.solid[y * w + w - 1] = 1;
  }
  return arena;
}

export function setSolid(arena: Arena, cx: number, cy: number, solid = true): void {
  if (cx < 0 || cy < 0 || cx >= arena.w || cy >= arena.h) return;
  arena.solid[cy * arena.w + cx] = solid ? 1 : 0;
}

/** Всё за пределами арены — стена */
export function isSolidCell(arena: Arena, cx: number, cy: number): boolean {
  if (cx < 0 || cy < 0 || cx >= arena.w || cy >= arena.h) return true;
  return arena.solid[cy * arena.w + cx] === 1;
}

export function isSolidAt(arena: Arena, px: number, py: number): boolean {
  return isSolidCell(arena, Math.floor(px / CELL), Math.floor(py / CELL));
}

/** Клетка, в которую упёрся последний rayWall */
export const rayHit = { cx: 0, cy: 0 };

/**
 * Первый вход отрезка в твёрдую клетку, точный обход сетки: доля пути 0..1 (0 — старт уже в стене);
 * 2 — отрезок свободен. Клетка попадания — в rayHit.
 */
export function rayWall(arena: Arena, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let cx = Math.floor(x0 / CELL);
  let cy = Math.floor(y0 / CELL);
  const sx = dx > 0 ? 1 : -1;
  const sy = dy > 0 ? 1 : -1;
  // доля пути до ближайшей вертикальной и горизонтальной границы клетки и шаг между границами
  let tx = dx !== 0 ? ((cx + (dx > 0 ? 1 : 0)) * CELL - x0) / dx : Infinity;
  let ty = dy !== 0 ? ((cy + (dy > 0 ? 1 : 0)) * CELL - y0) / dy : Infinity;
  const stepX = dx !== 0 ? CELL / Math.abs(dx) : Infinity;
  const stepY = dy !== 0 ? CELL / Math.abs(dy) : Infinity;
  let t = 0;
  while (t <= 1) {
    if (isSolidCell(arena, cx, cy)) {
      rayHit.cx = cx;
      rayHit.cy = cy;
      return t;
    }
    if (tx < ty) {
      t = tx;
      tx += stepX;
      cx += sx;
    } else {
      t = ty;
      ty += stepY;
      cy += sy;
    }
  }
  return 2;
}

/**
 * Выталкивает круг из стен. Первый проход — только грани (центр напротив стороны клетки),
 * дальше — углы: иначе на стыках клеток ровной стены круг цепляется за угол соседней клетки.
 */
export function resolveCircle(arena: Arena, c: { x: number; y: number }, r: number): void {
  for (let pass = 0; pass < 3; pass++) {
    const facesOnly = pass === 0;
    let moved = false;
    const x0 = Math.floor((c.x - r) / CELL);
    const x1 = Math.floor((c.x + r) / CELL);
    const y0 = Math.floor((c.y - r) / CELL);
    const y1 = Math.floor((c.y + r) / CELL);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (!isSolidCell(arena, cx, cy)) continue;
        const left = cx * CELL;
        const top = cy * CELL;
        const nx = c.x < left ? left : c.x > left + CELL ? left + CELL : c.x;
        const ny = c.y < top ? top : c.y > top + CELL ? top + CELL : c.y;
        const dx = c.x - nx;
        const dy = c.y - ny;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) {
          if (facesOnly && dx !== 0 && dy !== 0) continue;
          const d = Math.sqrt(d2);
          const push = (r - d) / d;
          c.x += dx * push;
          c.y += dy * push;
          moved = true;
        } else if (pushOutOfCell(arena, c, r, cx, cy)) {
          moved = true;
        }
      }
    }
    if (!moved && !facesOnly) break;
  }
}

/** Центр внутри клетки: наружу по оси наименьшего проникновения, но только в свободного соседа */
function pushOutOfCell(arena: Arena, c: { x: number; y: number }, r: number, cx: number, cy: number): boolean {
  const left = cx * CELL;
  const top = cy * CELL;
  let best = Infinity;
  let ax = 0;
  let ay = 0;
  if (!isSolidCell(arena, cx - 1, cy) && c.x - left < best) {
    best = c.x - left;
    ax = -1;
    ay = 0;
  }
  if (!isSolidCell(arena, cx + 1, cy) && left + CELL - c.x < best) {
    best = left + CELL - c.x;
    ax = 1;
    ay = 0;
  }
  if (!isSolidCell(arena, cx, cy - 1) && c.y - top < best) {
    best = c.y - top;
    ax = 0;
    ay = -1;
  }
  if (!isSolidCell(arena, cx, cy + 1) && top + CELL - c.y < best) {
    best = top + CELL - c.y;
    ax = 0;
    ay = 1;
  }
  if (best === Infinity) return false;
  c.x += ax * (best + r);
  c.y += ay * (best + r);
  return true;
}
