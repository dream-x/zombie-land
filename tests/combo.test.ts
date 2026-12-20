import { expect, test } from 'vitest';
import { STEP } from '../src/core/config';
import { createRng } from '../src/core/rng';
import {
  createCityRun,
  enterCity,
  loadCityRunTuning,
  startSearch,
  stepCityRun,
  type CityEvent,
} from '../src/systems/cityRun';
import { loadDealsTuning } from '../src/systems/deals';
import { slowAt } from '../src/systems/props';
import { createRun, loadRunTuning, nextLevel, stepRun, type RunEvent } from '../src/systems/run';
import { createStreak, STREAK, streakKill, tickStreak } from '../src/systems/streak';
import { createDirector, loadWavesTuning } from '../src/systems/waves';
import {
  createArena,
  createWorld,
  loadTuning,
  spawnPickup,
  spawnZombie,
  step,
  type Input,
  type World,
  type ZombieKind,
} from '../src/systems/world';
import { damageZombie } from '../src/systems/zombies';

const IDLE: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };

function makeWorld(px = 160, py = 80, seed = 3): World {
  const world = createWorld({ seed, arena: createArena(24, 12), tuning: loadTuning(), playerX: px, playerY: py });
  world.zombieSpeedMul = 0;
  return world;
}

function spit(world: World, x: number, y: number, vx: number): void {
  world.spits.push({ x, y, vx, vy: 0, life: 2 });
}

// Удар монтировкой сбивает плевок в своей дуге; плевок за спиной долетает и ранит.
test('parry_crowbar_swing_destroys_spit_in_arc_but_not_behind', () => {
  const world = makeWorld();
  const p = world.player;
  spit(world, p.x + 22, p.y, -120);
  spit(world, p.x - 40, p.y, 120);
  const input: Input = { ...IDLE, aimX: p.x + 50, aimY: p.y, fire: true, weapon: 'crowbar' };
  let parried = 0;
  for (let i = 0; i < 30; i++) {
    input.fire = i === 0;
    step(world, input, STEP);
    parried += world.events.filter((e) => e.type === 'spitParried').length;
  }
  expect(parried).toBe(1);
  expect(world.spits).toHaveLength(0);
  expect(p.hp).toBe(p.maxHp - world.tuning.zombies.spitter.spitDamage);
});

// Толстяк лопается: соседей ранит, раненого толстяка добивает — тот лопается дальше по цепи;
// игрока вплотную задевает немного; на местах — лужи, которые вяжут и потом высыхают.
test('fatty_burst_chains_hurts_close_player_and_leaves_drying_puddles', () => {
  const world = makeWorld(115, 80);
  const B = world.tuning.zombies.fatty.burst;
  const a = spawnZombie(world, 'fatty', 130, 80);
  const b = spawnZombie(world, 'fatty', 165, 80);
  b.hp = 10;
  const near = spawnZombie(world, 'shambler', 130, 40);
  const chained = spawnZombie(world, 'runner', 200, 80);
  damageZombie(world, a, a.hp, 'uzi', 0, 0);
  step(world, IDLE, STEP);

  expect(world.events.filter((e) => e.type === 'slimeBurst')).toHaveLength(2);
  expect(b.state).toBe('dead');
  expect(chained.state).toBe('dead');
  expect(near.state).not.toBe('dead');
  expect(near.hp).toBe(world.tuning.zombies.shambler.hp - B.damage);
  expect(world.player.hp).toBe(world.player.maxHp - B.playerDamage);
  expect(world.puddles).toHaveLength(2);

  for (let i = 0; i < 60; i++) step(world, IDLE, STEP);
  expect(slowAt(world, 130, 80)).toBe(B.puddleMul);
  for (let t = 0; t < B.puddleLife; t += STEP) step(world, IDLE, STEP);
  expect(world.puddles).toHaveLength(0);
  expect(world.slowZones).toHaveLength(0);
});

// Серия: каждое убийство +1 до потолка, пауза дольше окна — снова ×1.
// В «Арене» серия перемножается с ×2 уровня, в «Городах» — с номером города.
test('streak_grows_per_kill_caps_resets_and_multiplies_level_mult', () => {
  const s = createStreak();
  const got = Array.from({ length: STREAK.max + 2 }, () => streakKill(s));
  expect(got).toEqual([...Array.from({ length: STREAK.max }, (_, i) => i + 1), STREAK.max, STREAK.max]);
  for (let t = 0; t < STREAK.window - 0.1; t += STEP) tickStreak(s, STEP);
  expect(s.mult).toBe(STREAK.max);
  for (let t = 0; t < 0.2; t += STEP) tickStreak(s, STEP);
  expect(s.mult).toBe(1);

  const world = makeWorld();
  const run = createRun(loadRunTuning());
  nextLevel(run);
  const dir = createDirector(world, 2, loadWavesTuning());
  const die = (kind: ZombieKind): void => {
    world.events.push({ type: 'zombieDied', id: 0, kind, x: 0, y: 0, by: 'uzi', angle: 0 });
  };
  die('shambler');
  die('shambler');
  die('runner');
  const out: RunEvent[] = [];
  stepRun(run, world, dir, { x: -99, y: -99, r: 1 }, STEP, out);
  const Z = world.tuning.zombies;
  expect(out.flatMap((e) => (e.type === 'scored' ? [e.points] : []))).toEqual([
    Z.shambler.score * 2 * 1,
    Z.shambler.score * 2 * 2,
    Z.runner.score * 2 * 3,
  ]);

  const city = createCityRun(4, loadCityRunTuning(), loadWavesTuning(), 3);
  const stage = enterCity(city, loadTuning(), loadDealsTuning(), null);
  startSearch(city);
  stage.world.events.length = 0;
  stage.world.events.push({ type: 'zombieDied', id: 0, kind: 'shambler', x: 0, y: 0, by: 'uzi', angle: 0 });
  stage.world.events.push({ type: 'zombieDied', id: 0, kind: 'shambler', x: 0, y: 0, by: 'uzi', angle: 0 });
  const cityOut: CityEvent[] = [];
  stepCityRun(city, stage, STEP, cityOut);
  expect(cityOut.flatMap((e) => (e.type === 'scored' ? [e.points] : []))).toEqual([
    Z.shambler.score * 3 * 1,
    Z.shambler.score * 3 * 2,
  ]);
});

// «Вампир» лечит за убийство, но не больше leechPerSecond в секунду: толпа подмоги босса не лечит без меры.
test('vampire_heals_per_kill_but_no_more_than_cap_per_second', () => {
  const world = makeWorld();
  const p = world.player;
  const cap = world.tuning.player.leechPerSecond;
  const killMany = (n: number): void => {
    for (let i = 0; i < n; i++) {
      const z = spawnZombie(world, 'shambler', 40 + i * 12, 30);
      damageZombie(world, z, z.hp, 'uzi', 0, 0);
    }
  };
  p.hp = 50;
  killMany(5);
  expect(p.hp).toBe(50);

  world.mods.vampire = 2;
  for (let i = 0; i < 60; i++) step(world, IDLE, STEP);
  killMany(10);
  expect(p.hp).toBeCloseTo(50 + cap, 6);
  for (let i = 0; i < 30; i++) step(world, IDLE, STEP);
  killMany(10);
  expect(p.hp).toBeCloseTo(50 + cap * 1.5, 6);
  // одиночное убийство, когда запас полон, — ровно vampire
  for (let i = 0; i < 60; i++) step(world, IDLE, STEP);
  killMany(1);
  expect(p.hp).toBeCloseTo(50 + cap * 1.5 + 2, 6);
});

/** Бой со всеми новыми правилами: бегуны петляют, толстяки лопаются, плевки сбиваются, магнит и вампир включены */
function brawl(seed: number): string {
  const world = createWorld({ seed, arena: createArena(30, 18), tuning: loadTuning(), playerX: 240, playerY: 144 });
  world.mods.magnet = 4;
  world.mods.vampire = 1;
  const kinds: ZombieKind[] = ['runner', 'fatty', 'spitter', 'shambler'];
  const rng = createRng(seed + 1);
  for (let i = 0; i < 32; i++) spawnZombie(world, kinds[i % 4], 24 + rng.next() * 430, 24 + rng.next() * 240);
  for (let i = 0; i < 6; i++) spawnPickup(world, i % 2 ? 'shells' : 'medkit', 200 + i * 15, 100);
  const input: Input = { ...IDLE };
  for (let i = 0; i < 900; i++) {
    world.player.hp = Math.max(world.player.hp, 40);
    input.moveX = Math.cos(i * 0.017);
    input.moveY = Math.sin(i * 0.011);
    const z = world.zombies[0];
    input.aimX = z ? z.x : 0;
    input.aimY = z ? z.y : 0;
    input.fire = true;
    input.weapon = (['crowbar', 'shotgun', 'uzi'] as const)[Math.floor(i / 150) % 3];
    step(world, input, STEP);
  }
  const { time, player, zombies, spits, pickups, puddles, stats } = world;
  return JSON.stringify({ time, player, zombies, spits, pickups, puddles, stats });
}

// Тот же сид — тот же бой шаг в шаг: зигзаг, взрывы и лужи не тянут в симуляцию часы или Math.random.
test('combo_same_seed_same_brawl', () => {
  const a = brawl(9);
  expect(a).toBe(brawl(9));
  expect(a).not.toBe(brawl(10));
});
