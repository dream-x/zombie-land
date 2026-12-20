import { scoreLimit } from '../core/scoreLimits';
import runJson from '../data/tuning/run.json';
import { cargoIntact, cargoPct, deliveryPay, stepCargo, type CargoHit } from './cargo';
import { createStreak, streakKill, tickStreak, type Streak } from './streak';
import type { WaveDirector } from './waves';
import type { World } from './world';

export interface RunTuning {
  /** сколько секунд открыт выход после зачистки уровня */
  exitSeconds: number;
  /** во сколько раз растёт множитель очков за уровень */
  multPerLevel: number;
}

export type RunPhase = 'fighting' | 'exitOpen' | 'banked' | 'dead';

export interface Run {
  level: number;
  mult: number;
  /** оплата за доставку, пока груз не сдан: сгорает при смерти */
  atStake: number;
  /** выплачено при сдаче: atStake × сохранность (с премией) — это и есть рекорд */
  banked: number;
  /** сохранность груза 0..1: весь забег один и тот же груз, удары её только снижают */
  cargo: number;
  phase: RunPhase;
  exitTimer: number;
  kills: number;
  time: number;
  /** id взятых сделок: живут до конца забега, новый забег — пусто */
  deals: string[];
  /** серия убийств: её множитель перемножается с mult уровня */
  streak: Streak;
  tuning: RunTuning;
}

export type RunEvent =
  | { type: 'waveStart'; wave: number; waves: number }
  | { type: 'waveCleared'; wave: number }
  | { type: 'levelCleared' }
  | { type: 'exitOpened'; seconds: number }
  | { type: 'exitTick'; secondsLeft: number }
  | { type: 'exitClosed' }
  /** груз сдан: score — выплата; stake — сколько было к оплате; cargo — сохранность, %; premium — премия за сохранность */
  | { type: 'banked'; score: number; level: number; stake: number; cargo: number; premium: boolean }
  | { type: 'died'; lost: number; level: number }
  | { type: 'scored'; points: number; atStake: number }
  | CargoHit;

export function loadRunTuning(): RunTuning {
  return structuredClone(runJson);
}

export function createRun(tuning: RunTuning): Run {
  return {
    level: 1,
    mult: 1,
    atStake: 0,
    banked: 0,
    cargo: 1,
    phase: 'fighting',
    exitTimer: 0,
    kills: 0,
    time: 0,
    deals: [],
    streak: createStreak(),
    tuning,
  };
}

// 600 шагов по 1/60 накапливают ошибку: без допуска тик на границе секунды съезжает на шаг
const wholeSeconds = (t: number): number => Math.ceil(t - 1e-6);

/** Раз в фиксированный шаг ПОСЛЕ шага мира и stepDirector: читает world.events этого шага */
export function stepRun(
  run: Run,
  world: World,
  dir: WaveDirector,
  exit: { x: number; y: number; r: number },
  dt: number,
  out: RunEvent[],
): void {
  if (run.phase === 'banked' || run.phase === 'dead') return;
  run.time += dt;
  tickStreak(run.streak, dt);

  for (let i = 0; i < world.events.length; i++) {
    const e = world.events[i];
    let raw = 0;
    if (e.type === 'zombieDied') {
      // серия × «остаться = ×2»: множители перемножаются; джекпот ящика серия не трогает
      raw = world.tuning.zombies[e.kind].score * streakKill(run.streak);
      run.kills++;
    } else if (e.type === 'crateOpened') raw = e.points;
    if (raw <= 0) continue;
    const points = Math.round(raw * run.mult * world.mods.scoreMul * world.difficulty.score);
    run.atStake = Math.min(Number.MAX_SAFE_INTEGER, run.atStake + points);
    out.push({ type: 'scored', points, atStake: run.atStake });
  }

  // удары этого шага мнут груз; последний удар перед смертью тоже виден в HUD
  run.cargo = stepCargo(run.cargo, world, out);

  const p = world.player;
  if (!p.alive) {
    out.push({ type: 'died', lost: run.atStake, level: run.level });
    run.atStake = 0;
    run.phase = 'dead';
    return;
  }

  if (run.phase === 'fighting') {
    if (dir.phase !== 'done') return;
    run.phase = 'exitOpen';
    run.exitTimer = run.tuning.exitSeconds;
    out.push({ type: 'exitOpened', seconds: run.exitTimer });
    out.push({ type: 'exitTick', secondsLeft: wholeSeconds(run.exitTimer) });
    return;
  }

  // выход закрылся: ждём, пока сцена соберёт следующий уровень и вызовет nextLevel
  if (run.exitTimer <= 0) return;

  const dx = p.x - exit.x;
  const dy = p.y - exit.y;
  const reach = p.r + exit.r;
  if (dx * dx + dy * dy <= reach * reach) {
    run.phase = 'banked';
    run.banked = Math.min(scoreLimit('arena', run.level), deliveryPay(run.atStake, run.cargo));
    out.push({
      type: 'banked',
      score: run.banked,
      level: run.level,
      stake: run.atStake,
      cargo: cargoPct(run.cargo),
      premium: cargoIntact(run.cargo),
    });
    return;
  }

  const before = wholeSeconds(run.exitTimer);
  run.exitTimer -= dt;
  const after = wholeSeconds(run.exitTimer);
  if (after <= 0) {
    run.exitTimer = 0;
    out.push({ type: 'exitClosed' });
  } else if (after < before) {
    out.push({ type: 'exitTick', secondsLeft: after });
  }
}

/** Сцена вызывает после того, как собрала следующую арену, мир и директора волн */
export function nextLevel(run: Run): void {
  run.level++;
  run.mult = Math.min(Number.MAX_SAFE_INTEGER, run.mult * run.tuning.multPerLevel);
  run.phase = 'fighting';
  run.exitTimer = 0;
}
