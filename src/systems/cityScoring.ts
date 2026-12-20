import type { CityEvent, CityRun } from './cityRun';
import type { World } from './types';

/** Общая формула награды за врагов, цели и места интереса. */
export function awardCityPoints(run: CityRun, world: World, raw: number, out: CityEvent[]): number {
  const points = Math.round(raw * run.level * world.mods.scoreMul * world.difficulty.score);
  if (points > 0) {
    run.stake += points;
    out.push({ type: 'scored', points, score: run.stake });
  }
  return points;
}
