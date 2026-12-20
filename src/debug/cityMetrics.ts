import { cargoPct } from '../systems/cargo';
import { goalProgress, type CityRun, type CityStage } from '../systems/cityRun';
import type { CityStory } from '../systems/storyGen';

/** Диагностика захвата не участвует в отрисовке и не меняет симуляцию. */
export function cityMetrics(
  run: CityRun,
  stage: CityStage,
  story: CityStory,
  district: number,
  stepMs: number,
  stepMsMax: number,
): void {
  const { world: w, pois } = stage;
  const p = w.player;
  const { done } = goalProgress(run);
  const m = window.__metrics;
  m.pois = stage.plan.pois.map((q) => q.kind).join(',');
  m.props = w.props.length;
  m.dark = pois.dark;
  m.slimed = pois.slimed;
  m.level = run.level;
  m.phase = run.phase;
  m.hasKey = run.hasKey;
  m.goal = run.goal.kind;
  m.weather = run.weather;
  m.goalDone = done;
  m.doorOpen = run.doorOpen;
  m.score = run.score;
  m.stake = run.stake;
  m.cargo = cargoPct(run.cargo);
  m.noise = Math.round(run.noise * 100) / 100;
  m.kills = run.kills;
  m.streak = run.streak.mult;
  m.cleared = run.cleared;
  m.playerHp = p.hp;
  m.zombies = w.zombies.length;
  m.bosses = w.bosses.length;
  m.city = story.cityName;
  m.district = district < 0 ? null : stage.plan.districts[district].kind;
  m.map = `${stage.plan.arena.w}x${stage.plan.arena.h}`;
  m.stepMs = Math.round(stepMs * 1000) / 1000;
  m.stepMsMax = Math.round(stepMsMax * 1000) / 1000;
  m.deals = run.deals.join(',');
  m.upgrades = Object.entries(run.upgrades)
    .map(([id, n]) => `${id}:${n}`)
    .join(',');
  m.contract = run.contract?.kind ?? null;
  m.contractStatus = run.contract?.status ?? null;
  m.chain = run.chain;
  m.decoy = w.decoy?.left ?? 0;
}
