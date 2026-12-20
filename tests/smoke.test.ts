import { expect, test } from 'vitest';
import { CELL, STEP } from '../src/core/config';
import { generateLevel } from '../src/systems/arenaGen';
import { generateCity } from '../src/systems/cityGen';
import { bfs, tracePath } from '../src/systems/cityGen/paths';
import { createRun, loadRunTuning, nextLevel, stepRun, type RunEvent } from '../src/systems/run';
import { createDirector, levelSpeedMul, loadWavesTuning, stepDirector } from '../src/systems/waves';
import { createWorld, loadTuning, step, type Input, type World } from '../src/systems/world';
import { botInput, keepAlive, worldDigest, worldProblems } from './helpers/bot';

/** Один уровень «Арены» под управлением бота; возвращает события забега и первую найденную проблему. */
function playArenaLevel(
  seed: number,
  level: number,
  maxSeconds: number,
): { events: string[]; problem: string | null; world: World } {
  const plan = generateLevel(seed, level);
  const world = createWorld({
    seed,
    arena: plan.arena,
    tuning: loadTuning(),
    playerX: plan.playerStart.x,
    playerY: plan.playerStart.y,
  });
  const wavesT = loadWavesTuning();
  world.zombieSpeedMul = levelSpeedMul(level, wavesT);
  const run = createRun(loadRunTuning());
  for (let l = 1; l < level; l++) nextLevel(run);
  const dir = createDirector(world, level, wavesT);
  const seen: string[] = [];
  const events: RunEvent[] = [];
  for (let tick = 0; tick < maxSeconds / STEP; tick++) {
    keepAlive(world);
    step(world, botInput(world, tick), STEP);
    events.length = 0;
    stepDirector(dir, world, STEP, events);
    stepRun(run, world, dir, plan.exit, STEP, events);
    for (const e of events) seen.push(e.type);
    if (tick % 15 === 0) {
      const bad = worldProblems(world);
      if (bad.length) return { events: seen, problem: `tick ${tick}: ${bad[0]}`, world };
    }
    if (seen.includes('exitOpened')) break;
  }
  return { events: seen, problem: null, world };
}

// Главная страховка «Арены»: на разных сидах и уровнях бой не ломается и три волны кончаются открытым выходом.
test.each([
  [1, 1],
  [2, 2],
  [3, 4],
  [4, 6],
  [5, 8],
])('smoke_arena_seed_%i_level_%i_bot_clears_three_waves_and_exit_opens', (seed, level) => {
  const r = playArenaLevel(seed, level, 240);
  expect(r.problem).toBeNull();
  expect(r.events.filter((e) => e === 'waveStart')).toHaveLength(3);
  expect(r.events).toContain('exitOpened');
  expect(r.world.stats.kills).toBeGreaterThan(5);
});

// Один и тот же сид → тот же бой шаг в шаг. Падает, если в симуляцию попали Math.random, часы или порядок обхода.
test('smoke_arena_same_seed_gives_identical_fight', () => {
  const a = playArenaLevel(11, 3, 40);
  const b = playArenaLevel(11, 3, 40);
  expect(worldDigest(a.world)).toBe(worldDigest(b.world));
  expect(a.events).toEqual(b.events);
});

/** Игрок идёт по кратчайшему пути клетка за клеткой; возвращает, дошёл ли до цели за отведённое время. */
function walkTo(world: World, target: { x: number; y: number }, maxSeconds: number): boolean {
  const { arena } = world;
  const cell = (x: number, y: number): number => Math.floor(y / CELL) * arena.w + Math.floor(x / CELL);
  const dist = bfs(arena.solid, arena.w, [cell(target.x, target.y)]);
  const input: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
  for (let tick = 0; tick < maxSeconds / STEP; tick++) {
    const p = world.player;
    if (Math.hypot(p.x - target.x, p.y - target.y) < CELL) return true;
    const path = tracePath(dist, arena.w, cell(p.x, p.y), 2);
    const next = path[path.length - 1];
    const nx = ((next % arena.w) + 0.5) * CELL;
    const ny = (Math.floor(next / arena.w) + 0.5) * CELL;
    const d = Math.hypot(nx - p.x, ny - p.y) || 1;
    input.moveX = (nx - p.x) / d;
    input.moveY = (ny - p.y) / d;
    input.aimX = nx;
    input.aimY = ny;
    keepAlive(world);
    step(world, input, STEP);
    if (tick % 30 === 0 && worldProblems(world).length) return false;
  }
  return false;
}

// Главная страховка «Городов»: настоящий игрок с настоящими столкновениями проходит старт → ключ → дверь босса → зал.
test.each([
  [1, 1],
  [7, 3],
  [14, 5],
])('smoke_city_seed_%i_level_%i_player_walks_start_key_door_boss_hall', (seed, level) => {
  const plan = generateCity(seed, level);
  const world = createWorld({
    seed,
    arena: plan.arena,
    tuning: loadTuning(),
    playerX: plan.playerStart.x,
    playerY: plan.playerStart.y,
  });
  expect(walkTo(world, plan.key, 240)).toBe(true);
  // ключ найден: дверь открывается, как это сделает сцена
  for (const c of plan.bossDoor.cells) plan.arena.solid[c.cy * plan.arena.w + c.cx] = 0;
  expect(walkTo(world, plan.bossArena.center, 240)).toBe(true);
  expect(worldProblems(world)).toEqual([]);
});

// Снимок боя: меняется только тогда, когда изменилась сама симуляция или её числа.
// Упал после правки, которая не должна была трогать бой — ищи побочный эффект.
// Упал после намеренной правки баланса — обнови снимок: npx vitest run -u tests/smoke.test.ts
test('smoke_arena_fight_matches_recorded_snapshot', () => {
  const r = playArenaLevel(21, 2, 25);
  expect(r.problem).toBeNull();
  expect(worldDigest(r.world)).toMatchSnapshot();
});
