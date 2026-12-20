import { expect, test } from 'vitest';
import { scoreLimit } from '../src/core/scoreLimits';
import { STEP } from '../src/core/config';
import { deliveryPay } from '../src/systems/cargo';
import { createRun, loadRunTuning, nextLevel, stepRun, type Run, type RunEvent } from '../src/systems/run';
import { createStreak, streakKill, tickStreak } from '../src/systems/streak';
import { createDirector, loadWavesTuning, stepDirector, type WaveDirector } from '../src/systems/waves';
import { createArena, createWorld, loadTuning, step, type Input, type World } from '../src/systems/world';
import { damageZombie } from '../src/systems/zombies';

const EXIT = { x: 40, y: 40, r: 8 };
const IDLE: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };

interface Sim {
  world: World;
  dir: WaveDirector;
  run: Run;
  events: RunEvent[];
  /** сумма очков убитых с серией, без множителя уровня */
  rawScore: number;
  spawned: number;
  minSpawnDist: number;
  tick(kill?: boolean): void;
}

function makeSim(level: number, seed = 5): Sim {
  const world = createWorld({ seed, arena: createArena(34, 20), tuning: loadTuning(), playerX: 272, playerY: 160 });
  const run = createRun(loadRunTuning());
  for (let l = 1; l < level; l++) nextLevel(run);
  const streak = createStreak();
  const sim: Sim = {
    world,
    dir: createDirector(world, level, loadWavesTuning()),
    run,
    events: [],
    rawScore: 0,
    spawned: 0,
    minSpawnDist: Infinity,
    tick(kill = true) {
      step(world, IDLE, STEP);
      if (kill) for (const z of world.zombies) if (z.state !== 'dead') damageZombie(world, z, z.hp, 'uzi', 0, 0);
      // по смертям шага: среди них и те, кого добил лопнувший толстяк
      tickStreak(streak, STEP);
      for (const e of world.events)
        if (e.type === 'zombieDied') sim.rawScore += world.tuning.zombies[e.kind].score * streakKill(streak);
      const before = world.zombies.length;
      stepDirector(sim.dir, world, STEP, sim.events);
      for (let i = before; i < world.zombies.length; i++) {
        const z = world.zombies[i];
        sim.spawned++;
        sim.minSpawnDist = Math.min(sim.minSpawnDist, Math.hypot(z.x - world.player.x, z.y - world.player.y));
      }
      stepRun(run, world, sim.dir, EXIT, STEP, sim.events);
    },
  };
  return sim;
}

function types(sim: Sim): string[] {
  return sim.events.map((e) => e.type).filter((t) => t !== 'scored');
}

function playUntil(sim: Sim, done: () => boolean, maxSteps = 6000): void {
  for (let i = 0; i < maxSteps && !done(); i++) sim.tick();
  expect(done()).toBe(true);
}

test('run_level_killed_every_step_goes_waves_exit_ticks_closed', () => {
  const sim = makeSim(1);
  playUntil(sim, () => sim.events.some((e) => e.type === 'exitClosed'));
  expect(types(sim)).toEqual([
    'waveStart',
    'waveCleared',
    'waveStart',
    'waveCleared',
    'waveStart',
    'waveCleared',
    'levelCleared',
    'exitOpened',
    ...Array<string>(10).fill('exitTick'),
    'exitClosed',
  ]);
  const ticks = sim.events.flatMap((e) => (e.type === 'exitTick' ? [e.secondsLeft] : []));
  expect(ticks).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  expect(sim.spawned).toBe(12 + 15 + 18);
  expect(sim.minSpawnDist).toBeGreaterThanOrEqual(120 - 3 * Math.SQRT2);
  expect(sim.run.kills).toBe(sim.spawned);

  // выход закрыт: стоять на нём поздно, фаза ждёт nextLevel
  sim.world.player.x = EXIT.x;
  sim.world.player.y = EXIT.y;
  sim.tick();
  expect(sim.run.phase).toBe('exitOpen');
  expect(sim.run.exitTimer).toBe(0);
  expect(sim.events.filter((e) => e.type === 'exitClosed').length).toBe(1);
  nextLevel(sim.run);
  expect(sim.run).toMatchObject({ level: 2, mult: 2, phase: 'fighting', atStake: sim.rawScore });
});

test('run_level3_score_is_kind_scores_times_4_and_hp_scaled', () => {
  const sim = makeSim(3);
  let fattyHp = 0;
  playUntil(sim, () => {
    for (const z of sim.world.zombies) if (z.kind === 'fatty') fattyHp = z.maxHp;
    return sim.run.phase === 'exitOpen';
  });
  expect(sim.run.mult).toBe(4);
  expect(sim.rawScore).toBeGreaterThan(0);
  expect(sim.run.atStake).toBe(sim.rawScore * 4);
  expect(fattyHp).toBe(Math.round(sim.world.tuning.zombies.fatty.hp * 1.16));
  const scored = sim.events.filter((e) => e.type === 'scored');
  expect(scored.length).toBe(sim.run.kills);
  expect(scored.at(-1)).toMatchObject({ atStake: sim.run.atStake });
});

// Сдал груз: выплата = к оплате × сохранность (87% — без премии), рекорд — выплата.
test('run_player_touches_open_exit_delivers_stake_times_cargo', () => {
  const sim = makeSim(1);
  playUntil(sim, () => sim.run.phase === 'exitOpen');
  const stake = sim.run.atStake;
  expect(stake).toBeGreaterThan(0);
  sim.run.cargo = 0.87;
  sim.world.player.x = EXIT.x + EXIT.r + sim.world.player.r - 1;
  sim.world.player.y = EXIT.y;
  sim.tick();
  const pay = Math.round(stake * 0.87);
  expect(deliveryPay(stake, 0.87)).toBe(pay);
  expect(sim.run).toMatchObject({ phase: 'banked', banked: pay });
  expect(sim.events.at(-1)).toEqual({ type: 'banked', score: pay, level: 1, stake, cargo: 87, premium: false });
  // после сдачи смерть уже ничего не сжигает
  sim.world.player.alive = false;
  sim.tick();
  expect(sim.run).toMatchObject({ phase: 'banked', banked: pay });
});

test('run_player_dies_at_stake_burns', () => {
  const sim = makeSim(1);
  playUntil(sim, () => sim.run.atStake > 0);
  const stake = sim.run.atStake;
  sim.world.player.alive = false;
  sim.tick(false);
  expect(sim.run).toMatchObject({ phase: 'dead', atStake: 0, banked: 0 });
  expect(sim.events.at(-1)).toEqual({ type: 'died', lost: stake, level: 1 });
  const n = sim.events.length;
  sim.tick(false);
  expect(sim.events.length).toBe(n);
});

test('arena payouts above one billion survive and remain safe integers', () => {
  for (const [level, stake] of [[19, 1_624_401_685], [100, Number.MAX_SAFE_INTEGER]]) {
    const { run, world, dir } = makeSim(level);
    run.phase = 'exitOpen';
    run.exitTimer = 1;
    run.atStake = stake;
    world.player.x = EXIT.x;
    world.player.y = EXIT.y;
    stepRun(run, world, dir, EXIT, STEP, []);
    expect(run.banked).toBe(Math.min(Number.MAX_SAFE_INTEGER, deliveryPay(stake, 1)));
    expect(run.banked).toBeLessThanOrEqual(scoreLimit('arena', level));
    expect(Number.isSafeInteger(run.banked)).toBe(true);
  }
});
