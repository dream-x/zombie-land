import { STEP } from '../core/config';
import { usePoi } from './cityPois';
import { applyRunMods, stepCityRun, type CityEvent, type CityRun, type CityStage } from './cityRun';
import { acceptDeal, offerInRange, type DealsTuning } from './deals';
import { step, type Input } from './world';

/** Один фиксированный шаг. События остаются доступны до следующего шага. */
export function stepCity(
  run: CityRun,
  stage: CityStage,
  deals: DealsTuning,
  input: Input,
  use: boolean,
  events: CityEvent[],
): void {
  const { world, offers, pois } = stage;
  events.length = 0;
  // Лаборатория может изменить параметры между любыми двумя шагами.
  applyRunMods(world, run, deals);
  step(world, input, STEP);
  stepCityRun(run, stage, STEP, events);

  if (!use || run.phase !== 'search' || !world.player.alive) return;
  if (usePoi(run, world, pois, events)) return;
  const index = offers.findIndex((o) => offerInRange(o, world.player, deals));
  if (index < 0 || !acceptDeal(offers[index], run.deals)) return;
  applyRunMods(world, run, deals);
  events.push({ type: 'dealAccepted', index });
}
