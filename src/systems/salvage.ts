import { CELL } from '../core/config';
import { tracePath } from './cityGen/paths';
import { UNREACHED } from './flow';
import type { World } from './types';

/** Ящик стоит в твёрдой клетке. Ищем ближайший доступный бок по уже рассчитанному полю зомби. */
export function salvageRoute({ arena, flow, crates }: World): number[] {
  if (flow.cell < 0) return [];
  let distance = UNREACHED;
  let approach = -1;
  let box = -1;
  for (const c of crates) {
    const cell = Math.floor(c.y / CELL) * arena.w + Math.floor(c.x / CELL);
    for (const next of [cell - arena.w, cell - 1, cell + 1, cell + arena.w]) {
      if (flow.dist[next] < distance) {
        distance = flow.dist[next];
        approach = next;
        box = cell;
      }
    }
  }
  if (box < 0) return [];
  const route = tracePath(flow.dist, arena.w, approach).reverse();
  route.push(box);
  return route;
}
