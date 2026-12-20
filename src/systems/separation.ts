import { CELL } from '../core/config';
import { resolveCircle } from './collision';
import type { Arena, Grid, World } from './types';

// Ячейка хеша должна быть не меньше суммы двух радиусов (толстяк 9 + 9), иначе пары теряются
const GRID = CELL * 1.5;

export function createGrid(arena: Arena): Grid {
  const cols = Math.ceil((arena.w * CELL) / GRID);
  const rows = Math.ceil((arena.h * CELL) / GRID);
  return { cols, rows, head: new Int32Array(cols * rows), next: new Int32Array(256) };
}

function clampCell(v: number, max: number): number {
  const c = Math.floor(v / GRID);
  return c < 0 ? 0 : c >= max ? max - 1 : c;
}

/** Мягко расталкивает зомби друг от друга и от игрока, затем возвращает всех из стен */
export function separateZombies(world: World): void {
  const g = world.grid;
  const zs = world.zombies;
  const n = zs.length;
  if (g.next.length < n) g.next = new Int32Array(n * 2);
  g.head.fill(-1);
  for (let i = 0; i < n; i++) {
    const c = clampCell(zs[i].y, g.rows) * g.cols + clampCell(zs[i].x, g.cols);
    g.next[i] = g.head[c];
    g.head[c] = i;
  }

  const k = world.tuning.zombies.common.separation;
  for (let i = 0; i < n; i++) {
    const a = zs[i];
    const gx = clampCell(a.x, g.cols);
    const gy = clampCell(a.y, g.rows);
    for (let cy = Math.max(0, gy - 1); cy <= gy + 1 && cy < g.rows; cy++) {
      for (let cx = Math.max(0, gx - 1); cx <= gx + 1 && cx < g.cols; cx++) {
        for (let j = g.head[cy * g.cols + cx]; j !== -1; j = g.next[j]) {
          if (j <= i) continue;
          const b = zs[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          const min = a.r + b.r;
          let d2 = dx * dx + dy * dy;
          if (d2 >= min * min) continue;
          if (d2 < 1e-6) {
            // точное наложение: разводим по фиксированной оси, чтобы не делить на ноль
            dx = 1;
            dy = 0;
            d2 = 1;
          }
          const d = Math.sqrt(d2);
          const push = ((min - d) * k) / d;
          const shareA = b.r / min; // крупный двигает мелкого сильнее
          a.x -= dx * push * shareA;
          a.y -= dy * push * shareA;
          b.x += dx * push * (1 - shareA);
          b.y += dy * push * (1 - shareA);
        }
      }
    }
  }

  const p = world.player;
  const share = p.alive ? world.tuning.player.pushShare : 0;
  let playerMoved = false;
  for (let i = 0; i < n; i++) {
    const z = zs[i];
    const dx = z.x - p.x;
    const dy = z.y - p.y;
    const min = z.r + p.r;
    const d2 = dx * dx + dy * dy;
    if (d2 < min * min && d2 > 1e-6) {
      const d = Math.sqrt(d2);
      const push = (min - d) / d;
      z.x += dx * push * (1 - share);
      z.y += dy * push * (1 - share);
      p.x -= dx * push * share;
      p.y -= dy * push * share;
      playerMoved = playerMoved || share > 0;
    }
    resolveCircle(world.arena, z, z.r);
  }
  if (playerMoved) resolveCircle(world.arena, p, p.r);
}
