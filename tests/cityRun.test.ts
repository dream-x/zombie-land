import { beforeEach, expect, test, vi } from 'vitest';
import { CELL, STEP } from '../src/core/config';
import { CITY_SCHEMA_VERSION, loadCityScores, migrateCityScores, saveCityScore } from '../src/core/cityScores';
import { damageBoss } from '../src/systems/boss';
import { bfs, tracePath } from '../src/systems/cityGen/paths';
import { generateCity } from '../src/systems/cityGen';
import { deliveryPay } from '../src/systems/cargo';
import {
  cityBudget,
  createCityRun,
  districtCrowd,
  doorSpot,
  enterCity,
  inHall,
  kindUnlocked,
  loadCityRunTuning,
  nextCity,
  startSearch,
  stepCityRun,
  zombieCost,
  type CityEvent,
  type CityRun,
  type CityStage,
} from '../src/systems/cityRun';
import { stepCity } from '../src/systems/citySimulation';
import { loadDealsTuning } from '../src/systems/deals';
import { loadWavesTuning } from '../src/systems/waves';
import { isSolidCell, loadTuning, step, type Input, type ZombieKind } from '../src/systems/world';
import { keepAlive, worldDigest, worldProblems } from './helpers/bot';

function begin(seed: number, level = 1): { run: CityRun; stage: CityStage } {
  const run = createCityRun(seed, loadCityRunTuning(), loadWavesTuning(), level);
  const stage = enterCity(run, loadTuning(), loadDealsTuning(), null);
  startSearch(run);
  return { run, stage };
}

/** Неуязвимый игрок идёт по кратчайшему пути к цели; onTick — проверка после каждого шага. */
function walk(
  run: CityRun,
  stage: CityStage,
  target: { x: number; y: number },
  maxSeconds: number,
  seen: string[],
  stop: (seen: string[]) => boolean,
  onTick?: (before: number) => void,
): void {
  const { world } = stage;
  const { arena } = world;
  const cell = (x: number, y: number): number => Math.floor(y / CELL) * arena.w + Math.floor(x / CELL);
  const dist = bfs(arena.solid, arena.w, [cell(target.x, target.y)]);
  const input: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
  const out: CityEvent[] = [];
  for (let tick = 0; tick < maxSeconds / STEP && !stop(seen); tick++) {
    const p = world.player;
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
    const before = world.nextId;
    step(world, input, STEP);
    out.length = 0;
    stepCityRun(run, stage, STEP, out);
    for (const e of out) seen.push(e.type);
    onTick?.(before);
  }
}

/** Добивает босса и его осколки; возвращает события похода. */
function killBoss(run: CityRun, stage: CityStage, seen: string[]): void {
  const { world } = stage;
  const idle: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
  const out: CityEvent[] = [];
  for (let tick = 0; tick < 600 && run.phase === 'bossFight'; tick++) {
    keepAlive(world);
    step(world, idle, STEP);
    // урон после шага мира: событие bossDied должно дожить до stepCityRun
    for (const b of world.bosses.slice()) damageBoss(world, b, 1e9, 'uzi', Math.PI);
    out.length = 0;
    stepCityRun(run, stage, STEP, out);
    for (const e of out) seen.push(e.type);
  }
}

// Главная страховка похода: старт → ключ → дверь → зал → босс → следующий город, без Phaser.
test('cityRun_walk_to_key_opens_door_boss_spawns_in_hall_and_next_city_is_harder', () => {
  const { run, stage } = begin(14);
  const { plan, world } = stage;
  const doorSolid = (): boolean => plan.bossDoor.cells.every((c) => isSolidCell(plan.arena, c.cx, c.cy));
  const seen: string[] = [];
  expect(doorSolid()).toBe(true);

  walk(run, stage, plan.key, 240, seen, (s) => s.includes('keyTaken'));
  expect(seen).toContain('keyTaken');
  expect(seen).toContain('doorOpened');
  expect(run.hasKey).toBe(true);
  expect(doorSolid()).toBe(false);
  expect(world.bosses).toHaveLength(0);

  walk(run, stage, doorSpot(plan, -4), 240, seen, (s) => s.includes('bossSpawned'));
  expect(seen).toContain('bossSpawned');
  expect(run.phase).toBe('bossFight');
  expect(world.bosses).toHaveLength(1);
  expect(Math.hypot(world.bosses[0].x - plan.bossArena.center.x, world.bosses[0].y - plan.bossArena.center.y)).toBeLessThan(4);
  // дверь закрылась за игроком, и город в зал не попал
  expect(doorSolid()).toBe(true);
  expect(world.zombies.every((z) => inHall(plan, z.x, z.y))).toBe(true);
  expect(worldProblems(world)).toEqual([]);

  // получатель лёг — груз вручён: выплата = к оплате (с боссом) × сохранность
  const stake = run.stake;
  const cargo = run.cargo;
  killBoss(run, stage, seen);
  expect(seen).toContain('bossDefeated');
  expect(seen.filter((e) => e === 'cityCleared')).toHaveLength(1);
  expect(run.phase).toBe('cleared');
  expect(run.cleared).toBe(1);
  expect(run.stake).toBe(0);
  expect(run.score).toBe(deliveryPay(stake + stage.boss.score, cargo));

  nextCity(run, stage);
  const second = enterCity(run, world.tuning, loadDealsTuning(), world.player);
  expect(run.level).toBe(2);
  expect(run.phase).toBe('briefing');
  expect(run.hasKey).toBe(false);
  // новый адрес — новый груз
  expect(run.cargo).toBe(1);
  expect(run.stake).toBe(0);
  expect(second.plan.key).not.toEqual(plan.key);
  expect(second.boss.level).toBe(2);
  expect(second.boss.score).toBeGreaterThan(stage.boss.score);
  expect(second.boss.chassis).not.toBe(stage.boss.chassis);
  expect(second.world.player.ammo).toEqual(world.player.ammo);
});

// Директор окружения: зомби вокруг игрока в пределах бюджета, рождаются за экраном и не в зале босса.
test('cityRun_director_keeps_zombies_within_budget_and_spawns_offscreen_outside_hall', () => {
  const { run, stage } = begin(7, 3);
  const { plan, world } = stage;
  const D = run.tuning.director;
  const seenIds = new Set<number>();
  let spawned = 0;
  let peak = 0;
  const bad: string[] = [];
  walk(run, stage, plan.key, 60, [], (s) => s.includes('keyTaken'), () => {
    const p = world.player;
    // зомби мест интереса (засада, гнездо, плевуны у лужи) рождаются рядом по своим правилам
    const local = new Set(stage.pois.list.flatMap((s) => s.ids));
    for (const z of world.zombies) {
      if (seenIds.has(z.id) || local.has(z.id)) continue;
      seenIds.add(z.id);
      spawned++;
      const d = Math.hypot(z.x - p.x, z.y - p.y);
      if (d < D.spawnMin - 12) bad.push(`zombie #${z.id} born ${d.toFixed(0)} px from the player`);
      if (inHall(plan, z.x, z.y)) bad.push(`zombie #${z.id} born in the boss hall`);
    }
    peak = Math.max(peak, zombieCost(world, run.waves));
    // запас — одна пачка самых дорогих зомби поверх бюджета
    const limit = cityBudget(run) + D.batchMax * run.waves.cost.fatty;
    if (zombieCost(world, run.waves) > limit) bad.push(`cost ${zombieCost(world, run.waves)} over ${limit.toFixed(1)}`);
  });
  expect(bad).toEqual([]);
  expect(spawned).toBeGreaterThan(10);
  expect(peak).toBeGreaterThan(5);
  expect(worldProblems(world)).toEqual([]);

  // игрок у порога зала: окружение молчит, далёкие зомби исчезают
  const idle: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
  const door = doorSpot(plan, 1);
  world.zombies.length = 0;
  world.player.x = door.x;
  world.player.y = door.y;
  const out: CityEvent[] = [];
  for (let tick = 0; tick < 20 / STEP; tick++) {
    keepAlive(world);
    step(world, idle, STEP);
    stepCityRun(run, stage, STEP, out);
  }
  expect(world.zombies).toHaveLength(0);
});

// Один сид → один и тот же поход шаг в шаг: в директоре нет Math.random и часов.
test('cityRun_same_seed_gives_identical_city_and_crowd', () => {
  const play = (): { digest: string; events: string[]; boss: string } => {
    const { run, stage } = begin(21, 2);
    const seen: string[] = [];
    walk(run, stage, stage.plan.key, 45, seen, () => false);
    return { digest: worldDigest(stage.world), events: seen, boss: JSON.stringify(stage.boss) };
  };
  const a = play();
  const b = play();
  expect(a.digest).toBe(b.digest);
  expect(a.events).toEqual(b.events);
  expect(a.boss).toBe(b.boss);
  // второй город — всегда половинки: клетка ключа — первая из двух
  expect(a.events).toContain('goalPart');
});

// Орда слышит: дробь копит шум до порога — одна короткая тревога, потом пауза; монтировка тихая, тревогу ключа шум не трогает.
test('cityRun_noise_threshold_raises_one_short_alarm_and_respects_cooldown', () => {
  const { run, stage } = begin(3, 2);
  const { world } = stage;
  const N = run.tuning.noise;
  const out: CityEvent[] = [];
  const heard = (): number => out.filter((e) => e.type === 'heard').length;
  const tick = (shots: ('shotgun' | 'uzi' | 'crowbar')[], seconds = STEP): void => {
    world.events.length = 0;
    for (const s of shots)
      world.events.push(
        s === 'crowbar' ? { type: 'swing', x: 0, y: 0, angle: 0 } : { type: 'shot', weapon: s, x: 0, y: 0, angle: 0 },
      );
    stepCityRun(run, stage, seconds, out);
  };
  const base = cityBudget(run);

  tick(['crowbar', 'crowbar', 'crowbar', 'crowbar']);
  tick(Array(20).fill('uzi'));
  expect(run.noise).toBeCloseTo(20 * N.perShot.uzi, 1);
  // дробь добирает шум до порога: тревога — ровно на том выстреле, который порог пересёк
  while (run.noise + N.perShot.shotgun < N.threshold) {
    tick(['shotgun']);
    expect(heard()).toBe(0);
  }
  tick(['shotgun']);
  expect(heard()).toBe(1);
  expect(run.noiseAlarm).toBeCloseTo(N.alarm.seconds, 1);
  expect(run.alarm).toBe(0);
  expect(cityBudget(run)).toBeCloseTo(base * N.alarm.budgetMul, 1);

  // пауза: сколько ни стреляй — вторая тревога только после cooldown
  for (let t = 0; t < N.cooldown - 1; t += 0.5) tick(['shotgun', 'shotgun', 'shotgun'], 0.5);
  expect(heard()).toBe(1);
  for (let t = 0; t < 2; t += 0.5) tick(['shotgun', 'shotgun', 'shotgun'], 0.5);
  expect(heard()).toBe(2);

  // тревога ключа длиннее: шум её не укорачивает и не подменяет
  run.noiseCooldown = 0;
  run.alarm = run.tuning.director.alarm.seconds;
  tick(['shotgun', 'shotgun', 'shotgun']);
  expect(heard()).toBe(2);
  expect(run.alarm).toBeGreaterThan(run.tuning.director.alarm.seconds - 1);

  // бой с боссом: шума нет
  run.alarm = 0;
  run.phase = 'bossFight';
  tick(['shotgun', 'shotgun', 'shotgun']);
  expect(heard()).toBe(2);
});

// Толпа квартала: любимый вид только тогда, когда он уже открыт по правилам волн; толстяк и плевун раньше срока не приходят.
test('cityRun_district_crowd_never_spawns_a_locked_kind', () => {
  const waves = loadWavesTuning();
  const plan = generateCity(4, 1);
  const at = (kind: string): { x: number; y: number } => {
    const d = plan.districts.find((q) => q.kind === kind) ?? plan.districts[0];
    return { x: (d.rect.cx + d.rect.w / 2) * CELL, y: (d.rect.cy + d.rect.h / 2) * CELL };
  };
  const crowd = (kind: string, level: number): string | null => {
    const run = createCityRun(4, loadCityRunTuning(), waves, level);
    const q = at(kind);
    return plan.districts.some((d) => d.kind === kind) ? districtCrowd(run, plan, q.x, q.y) : 'absent';
  };
  for (const [kind, want] of Object.entries(loadCityRunTuning().director.flavour.kinds))
    for (let level = 1; level <= 6; level++) {
      const got = crowd(kind, level);
      if (got === 'absent') continue;
      expect(got, `${kind}@${level}`).toBe(kindUnlocked(want as ZombieKind, level, waves) ? want : null);
    }

  // настоящий директор: пока толстяки и плевуны закрыты, их не рождают ни улицы, ни кварталы
  for (let level = 1; level <= 3; level++)
    for (let seed = 1; seed <= 4; seed++) {
      const { run, stage } = begin(seed, level);
      const kinds = new Set<string>();
      walk(run, stage, stage.plan.key, 50, [], () => false, () => {
        const local = new Set(stage.pois.list.flatMap((s) => s.ids));
        for (const z of stage.world.zombies) if (!local.has(z.id) && z.id !== run.goal.carrier) kinds.add(z.kind);
      });
      if (level < waves.composition.fatty.fromLevel) expect(kinds.has('fatty'), `${seed}/${level}`).toBe(false);
      if (level < waves.composition.spitter.fromLevel) expect(kinds.has('spitter'), `${seed}/${level}`).toBe(false);
    }
});

// Смерть кончает маршрут и сжигает оплату груза этого города; оплата умножается на номер города.
test('cityRun_death_ends_run_and_score_scales_with_city_number', () => {
  const { run, stage } = begin(5, 3);
  const { world } = stage;
  const out: CityEvent[] = [];
  world.events.push({ type: 'zombieDied', id: 1, kind: 'shambler', x: 0, y: 0, by: 'uzi', angle: 0 });
  stepCityRun(run, stage, STEP, out);
  const stake = world.tuning.zombies.shambler.score * 3;
  expect(run.stake).toBe(stake);
  expect(run.score).toBe(0);
  expect(run.kills).toBe(1);
  world.events.length = 0;
  world.player.alive = false;
  stepCityRun(run, stage, STEP, out);
  expect(run.phase).toBe('dead');
  expect(out.at(-1)).toEqual({ type: 'died', level: 3, score: 0, lost: stake });
  const n = out.length;
  stepCityRun(run, stage, STEP, out);
  expect(out).toHaveLength(n);
});

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});

// Доска почёта «Городов»: своя таблица, не трогает рекорды «Арены», мусор и чужая версия не роняют игру.
test('cityScores_roundtrip_sorted_and_migration_drops_garbage', () => {
  expect(loadCityScores()).toEqual([]);
  store.set('zombie-land.scores', JSON.stringify({ version: 2, scores: [{ score: 5, level: 1, date: 'd', name: 'A' }] }));
  saveCityScore({ name: 'Макс', score: 300, cities: 1, city: 'Нижний Гнилск', date: 'd1' });
  const list = saveCityScore({ name: 'Макс', score: 900, cities: 3, city: 'Мёртвоград', date: 'd2' });
  expect(list.map((s) => s.score)).toEqual([900, 300]);
  expect(loadCityScores()).toEqual(list);
  expect(JSON.parse(store.get('zombie-land.cityScores')!).version).toBe(CITY_SCHEMA_VERSION);
  expect(JSON.parse(store.get('zombie-land.scores')!).scores).toHaveLength(1);

  expect(migrateCityScores(null)).toEqual([]);
  expect(migrateCityScores({ version: CITY_SCHEMA_VERSION + 1, scores: list })).toEqual([]);
  expect(
    migrateCityScores({
      version: CITY_SCHEMA_VERSION,
      scores: [{ score: 'x' }, null, { score: 7, cities: 2.9, date: 'd' }, { score: -1, cities: 1, date: 'd' }],
    }),
  ).toEqual([{ name: '', score: 7, cities: 2, city: '', date: 'd' }]);
  store.set('zombie-land.cityScores', '{broken');
  expect(loadCityScores()).toEqual([]);
});

test('victory protects the player before the first post-boss world step', () => {
  const { run, stage } = begin(3);
  const { world } = stage;
  const p = world.player;
  run.phase = 'bossFight';
  p.hp = 1;
  p.invuln = 0;
  world.bossMines.push({ id: 1, x: p.x, y: p.y, fuse: STEP, r: 12, dmg: 20 });
  world.events.push({ type: 'bossDied', id: 2, x: p.x, y: p.y, angle: 0, mini: false, final: true, score: 500 });
  stepCityRun(run, stage, STEP, []);
  const idle: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
  stepCity(run, stage, loadDealsTuning(), idle, false, []);
  expect(world.bossMines).toHaveLength(0);
  expect(p.alive).toBe(true);
  expect(p.hp).toBe(1);
  nextCity(run, stage);
  expect(enterCity(run, world.tuning, loadDealsTuning(), p).world.player.hp).toBeGreaterThan(1);
});

test('city simulation applies a deal once and clears stale events on the next step', () => {
  const { run, stage } = begin(3);
  const p = stage.world.player;
  stage.offers = [{ x: p.x, y: p.y, id: 'greed', taken: false }];
  const events: CityEvent[] = [];
  const idle: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
  const deals = loadDealsTuning();
  stepCity(run, stage, deals, idle, true, events);
  expect(events).toContainEqual({ type: 'dealAccepted', index: 0 });
  expect(stage.world.mods.scoreMul).toBe(deals.pool.greed.scoreMul);
  stepCity(run, stage, deals, idle, true, events);
  expect(run.deals).toEqual(['greed']);
  expect(events.some((e) => e.type === 'dealAccepted')).toBe(false);
});
