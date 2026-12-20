import { expect, test } from 'vitest';
import { CELL, STEP } from '../src/core/config';
import { GOALS, type GoalKind } from '../src/systems/cityGen';
import { bfs, tracePath } from '../src/systems/cityGen/paths';
import {
  createCityRun,
  enterCity,
  loadCityRunTuning,
  startSearch,
  stepCityRun,
  type CityEvent,
  type CityRun,
  type CityStage,
} from '../src/systems/cityRun';
import { loadDealsTuning } from '../src/systems/deals';
import { loadWavesTuning } from '../src/systems/waves';
import { loadTuning, step, type Input } from '../src/systems/world';
import { damageZombie } from '../src/systems/zombies';
import { keepAlive, worldProblems } from './helpers/bot';

function begin(seed: number, level: number, goal: GoalKind): { run: CityRun; stage: CityStage } {
  const run = createCityRun(seed, loadCityRunTuning(), loadWavesTuning(), level);
  run.forceGoal = goal;
  const stage = enterCity(run, loadTuning(), loadDealsTuning(), null);
  startSearch(run);
  return { run, stage };
}

/**
 * Бот без рендера: идёт кратчайшим путём к точке where() (к соседней клетке, если там тело), рядом — бьёт монтировкой.
 * Зомби окружения убираются (кроме носителя): проверяется цель, а не бой. Возвращает события.
 */
function play(
  run: CityRun,
  stage: CityStage,
  where: () => { x: number; y: number } | null,
  seconds: number,
  stop: (e: string[]) => boolean,
  seen: string[],
): void {
  const { world } = stage;
  const { arena } = world;
  const cell = (x: number, y: number): number => Math.floor(y / CELL) * arena.w + Math.floor(x / CELL);
  const out: CityEvent[] = [];
  const input: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: 'crowbar' };
  let field: Int32Array | null = null;
  let target = -1;
  for (let tick = 0; tick < seconds / STEP && !stop(seen); tick++) {
    const to = where();
    const p = world.player;
    input.moveX = input.moveY = 0;
    input.fire = false;
    if (to) {
      const c = cell(to.x, to.y);
      if (c !== target || tick % 30 === 0) {
        target = c;
        const src = arena.solid[c] ? [c + 1, c - 1, c + arena.w, c - arena.w].filter((n) => !arena.solid[n]) : [c];
        field = bfs(arena.solid, arena.w, src);
      }
      const d = Math.hypot(to.x - p.x, to.y - p.y);
      const path = tracePath(field!, arena.w, cell(p.x, p.y), 2);
      const next = path[path.length - 1];
      const nx = ((next % arena.w) + 0.5) * CELL;
      const ny = (Math.floor(next / arena.w) + 0.5) * CELL;
      const nd = Math.hypot(nx - p.x, ny - p.y) || 1;
      // к телу (рубильник) — вплотную, к предмету — на него
      if (d > (arena.solid[c] ? CELL * 1.2 : 2)) {
        input.moveX = (nx - p.x) / nd;
        input.moveY = (ny - p.y) / nd;
      }
      input.aimX = to.x;
      input.aimY = to.y;
      input.fire = d < CELL * 1.6;
    }
    keepAlive(world);
    world.zombies = world.zombies.filter((z) => z.id === run.goal.carrier);
    step(world, input, STEP);
    out.length = 0;
    stepCityRun(run, stage, STEP, out);
    for (const e of out) seen.push(e.type);
    expect(worldProblems(world)).toEqual([]);
  }
}

/** Следующая часть цели для бота: как клавиша T в сцене */
function nextPart(run: CityRun, stage: CityStage): { x: number; y: number } | null {
  const g = run.goal;
  if (g.kind === 'carrier') return g.drop ?? stage.world.zombies.find((z) => z.id === g.carrier) ?? stage.plan.parts[0];
  return stage.plan.parts.find((_, i) => !g.done[i]) ?? null;
}

// Каждая цель проходится ботом: части по очереди → дверь открыта → зал → босс.
test('cityGoals_every_variant_is_passable_by_bot', () => {
  for (const goal of GOALS)
    for (const seed of [3, 11]) {
      const { run, stage } = begin(seed, 4, goal);
      const { plan, world } = stage;
      const seen: string[] = [];
      expect(plan.goal).toBe(goal);
      let killed = false;
      play(
        run,
        stage,
        () => {
          // носитель вышел и убегает — бот его не догонит; убиваем, как только заметил игрока
          const z = world.zombies.find((q) => q.id === run.goal.carrier);
          if (z?.flee?.on && !killed) {
            killed = true;
            damageZombie(world, z, 1e9, 'crowbar', 0, 0);
          }
          return nextPart(run, stage);
        },
        400,
        (s) => s.includes('keyTaken'),
        seen,
      );
      const at = `${goal} seed ${seed}`;
      expect(seen, at).toContain('keyTaken');
      expect(run.doorOpen, at).toBe(true);
      expect(run.goal.done.every(Boolean), at).toBe(true);
      const parts = seen.filter((e) => e === 'goalPart').length;
      // последняя часть — сразу «дверь открыта»; носитель упал — подсказка «поднимите ключ»
      expect(parts, at).toBe(goal === 'carrier' ? 1 : plan.parts.length - 1);
      if (goal === 'carrier') expect(seen, at).toContain('carrierFlee');
      if (goal === 'switches') expect(world.props.filter((q) => q.kind === 'switch' && q.on)).toHaveLength(3);
      // и в зал: босс выходит
      play(
        run,
        stage,
        () => plan.bossArena.center,
        240,
        (s) => s.includes('bossSpawned'),
        seen,
      );
      expect(seen, at).toContain('bossSpawned');
    }
}, 60_000);

// Рубильник щёлкает только монтировкой и будит округу; пули его не включают.
test('cityGoals_switch_needs_crowbar_and_wakes_a_wave', () => {
  const { run, stage } = begin(7, 5, 'switches');
  const { world } = stage;
  const sw = stage.plan.parts[0];
  const seen: string[] = [];
  // подойти вплотную
  play(
    run,
    stage,
    () => sw,
    300,
    () => Math.hypot(world.player.x - sw.x, world.player.y - sw.y) < CELL * 1.5,
    seen,
  );
  const shoot: Input = { moveX: 0, moveY: 0, aimX: sw.x, aimY: sw.y, fire: true, weapon: 'shotgun' };
  world.player.ammo.shells = 20;
  const out: CityEvent[] = [];
  for (let i = 0; i < 90; i++) {
    keepAlive(world);
    step(world, shoot, STEP);
    stepCityRun(run, stage, STEP, out);
  }
  expect(run.goal.done[0]).toBe(false);
  const before = world.nextId;
  world.zombies.length = 0;
  const swing: Input = { ...shoot, weapon: 'crowbar' };
  for (let i = 0; i < 60 && !run.goal.done[0]; i++) {
    keepAlive(world);
    step(world, swing, STEP);
    stepCityRun(run, stage, STEP, out);
  }
  expect(run.goal.done[0]).toBe(true);
  expect(out.some((e) => e.type === 'goalPart')).toBe(true);
  // волна: новые зомби появились сразу после щелчка
  expect(world.zombies.length).toBeGreaterThan(0);
  expect(world.nextId).toBeGreaterThan(before);
});
