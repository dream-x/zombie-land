import { expect, test } from 'vitest';
import { CELL, STEP } from '../src/core/config';
import en from '../src/data/i18n/en.json';
import ru from '../src/data/i18n/ru.json';
import tuning from '../src/data/tuning/city.json';
import { generateCity } from '../src/systems/cityGen';
import { bfs, tracePath } from '../src/systems/cityGen/paths';
import { POI_KINDS, type PoiKind } from '../src/systems/cityGen/pois';
import { ROULETTE, rouletteCost, usePoi, type PoiState } from '../src/systems/cityPois';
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
import { damageProp } from '../src/systems/props';
import { loadWavesTuning } from '../src/systems/waves';
import { isSolidCell, loadTuning, step, type Input } from '../src/systems/world';
import { damageZombie } from '../src/systems/zombies';
import { keepAlive, worldProblems } from './helpers/bot';

const P = tuning.pois;

/** Первый город (сиды с 1) данного уровня, где есть место вида kind: поход уже идёт, игрок на старте */
function cityWith(kind: PoiKind, level: number): { run: CityRun; stage: CityStage; s: PoiState } {
  for (let seed = 1; ; seed++) {
    if (!generateCity(seed, level).pois.some((p) => p.kind === kind)) continue;
    const run = createCityRun(seed, loadCityRunTuning(), loadWavesTuning(), level);
    const stage = enterCity(run, loadTuning(), loadDealsTuning(), null);
    startSearch(run);
    return { run, stage, s: stage.pois.list.find((q) => q.poi.kind === kind)! };
  }
}

const idle = (): Input => ({ moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null });

/** Шаги мира и похода; возвращает события мест в виде «вид:что[:деталь]» */
function run(r: CityRun, stage: CityStage, seconds: number, input: Input = idle(), each?: () => void): string[] {
  const seen: string[] = [];
  const out: CityEvent[] = [];
  for (let tick = 0; tick < Math.round(seconds / STEP); tick++) {
    keepAlive(stage.world);
    step(stage.world, input, STEP);
    each?.();
    out.length = 0;
    stepCityRun(r, stage, STEP, out);
    for (const e of out) if (e.type === 'poi') seen.push(`${e.kind}:${e.what}${e.detail ? `:${e.detail}` : ''}`);
  }
  return seen;
}

/** Центр свободной клетки вплотную к телу места */
function beside(stage: CityStage, at: { x: number; y: number }): { x: number; y: number } {
  const { arena } = stage.plan;
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const q = { x: at.x + dx * CELL, y: at.y + dy * CELL };
    if (!isSolidCell(arena, Math.floor(q.x / CELL), Math.floor(q.y / CELL))) return q;
  }
  throw new Error('no free cell beside the body');
}

function teleport(stage: CityStage, to: { x: number; y: number }): void {
  stage.world.player.x = to.x;
  stage.world.player.y = to.y;
  stage.world.zombies.length = 0;
}

test('pois_every_kind_has_plate_texts_in_both_languages', () => {
  const missing: string[] = [];
  for (const dict of [ru, en] as Record<string, string>[])
    for (const kind of POI_KINDS)
      for (const key of [`poi.${kind}.name`, `poi.${kind}.rule`]) if (!(key in dict)) missing.push(key);
  for (const o of ROULETTE) if (!(`poi.ev.spin.${o}` in ru)) missing.push(o);
  expect(missing).toEqual([]);
});

// Засада: вошёл — двери стали стенами и вылезла пачка; перебил пачку — двери открылись и больше не закрываются.
test('pois_ambush_shuts_doors_spawns_pack_and_opens_when_pack_is_dead', () => {
  const { run: r, stage, s } = cityWith('ambush', 2);
  const { world, plan } = stage;
  const doors = s.poi.data.cells!;
  const shut = (): boolean => doors.every((c) => isSolidCell(plan.arena, c.cx, c.cy));
  expect(doors.some((c) => isSolidCell(plan.arena, c.cx, c.cy))).toBe(false);

  teleport(stage, s.poi);
  const seen = run(r, stage, 0.5);
  expect(seen).toContain('ambush:ambushShut');
  expect(shut()).toBe(true);
  expect(s.ids.length).toBeGreaterThanOrEqual(P.ambush.pack);
  expect(stage.pois.lockdown).toBe(true);
  // пачка внутри, не вплотную к игроку
  for (const z of world.zombies.filter((q) => s.ids.includes(q.id)))
    expect(Math.hypot(z.x - s.poi.x, z.y - s.poi.y)).toBeGreaterThan(CELL);
  expect(worldProblems(world)).toEqual([]);

  const score = r.stake;
  const after = run(r, stage, 0.5, idle(), () => {
    for (const z of world.zombies) if (s.ids.includes(z.id)) damageZombie(world, z, 1e9, 'uzi', 0, 0);
  });
  expect(after).toContain('ambush:ambushOpen');
  expect(shut()).toBe(false);
  expect(s.state).toBe('done');
  expect(r.stake).toBeGreaterThan(score);
  expect(run(r, stage, 1)).not.toContain('ambush:ambushShut');
});

// Засада не держит вечно: время вышло — двери открыты, даже если пачка жива.
test('pois_ambush_opens_by_timer', () => {
  const { run: r, stage, s } = cityWith('ambush', 1);
  teleport(stage, s.poi);
  const seen = run(r, stage, P.ambush.seconds + 1);
  expect(seen).toContain('ambush:ambushShut');
  expect(seen).toContain('ambush:ambushOpen');
  expect(s.poi.data.cells!.some((c) => isSolidCell(stage.plan.arena, c.cx, c.cy))).toBe(false);
});

// Слизь: в луже игрок и зомби идут медленнее ровно в mul раз.
test('pois_slime_slows_player_and_zombies', () => {
  const { run: r, stage, s } = cityWith('slime', 1);
  const { world } = stage;
  const blob = s.poi.data.blobs![0];
  const walked = (from: { x: number; y: number }): number => {
    teleport(stage, from);
    const x0 = world.player.x;
    const y0 = world.player.y;
    // короткий отрезок от центра лужи: за 0.1 с игрок из неё не выйдет
    run(r, stage, 0.1, { ...idle(), moveX: 1 });
    return Math.hypot(world.player.x - x0, world.player.y - y0);
  };
  const inSlime = walked(blob);
  expect(stage.pois.slimed).toBe(true);
  const onRoad = walked(stage.plan.playerStart);
  expect(stage.pois.slimed).toBe(false);
  expect(onRoad).toBeGreaterThan(5);
  expect(inSlime / onRoad).toBeGreaterThan(P.slime.mul - 0.08);
  expect(inSlime / onRoad).toBeLessThan(P.slime.mul + 0.08);
});

// Гнездо: плодит зомби, пока игрок рядом; сломали — клетка свободна, очки выданы, новых не появляется.
test('pois_nest_spawns_until_destroyed', () => {
  const { run: r, stage, s } = cityWith('nest', 1);
  const { world, plan } = stage;
  const cell = { cx: Math.floor(s.poi.x / CELL), cy: Math.floor(s.poi.y / CELL) };
  expect(isSolidCell(plan.arena, cell.cx, cell.cy)).toBe(true);
  teleport(stage, s.poi.approach);
  expect(run(r, stage, P.nest.interval * 2.5)).toContain('nest:nestSpawn');
  expect(s.ids.length).toBeGreaterThan(0);
  expect(s.ids.length).toBeLessThanOrEqual(P.nest.cap);

  const nest = world.props.find((q) => q.kind === 'nest' && q.poi === s.poi.id)!;
  const score = r.stake;
  let hit = false;
  const seen = run(r, stage, 0.2, idle(), () => {
    if (!hit) damageProp(world, nest, 1e9, 0, world.player.x, world.player.y);
    hit = true;
  });
  expect(seen).toContain('nest:nestDead');
  expect(isSolidCell(plan.arena, cell.cx, cell.cy)).toBe(false);
  expect(r.stake).toBeGreaterThan(score);
  world.zombies.length = 0;
  s.ids.length = 0;
  expect(run(r, stage, P.nest.interval * 4)).not.toContain('nest:nestSpawn');
  expect(s.ids).toEqual([]);
});

// Срез: ворота не открыть с обратной стороны; с засова — открываются и путь ключ → дверь босса короче на saving.
test('pois_shortcut_opens_only_from_latch_side_and_shortens_key_to_door_path', () => {
  const { run: r, stage, s } = cityWith('shortcut', 2);
  const { world, plan } = stage;
  const { arena } = plan;
  const d = s.poi.data;
  const cellAt = (q: { x: number; y: number }): number => Math.floor(q.y / CELL) * arena.w + Math.floor(q.x / CELL);
  const mid = plan.bossDoor.cells[plan.bossDoor.cells.length >> 1];
  const at = mid.cy * arena.w + mid.cx;
  const front = [at - 1, at + 1, at - arena.w, at + arena.w].filter((n) => !arena.solid[n]);
  const keyToDoor = (): number => Math.min(...front.map((f) => bfs(arena.solid, arena.w, [f])[cellAt(plan.key)]).filter((v) => v >= 0));
  const closed = keyToDoor();
  const gate = world.props.filter((q) => q.kind === 'gate' && q.poi === s.poi.id);
  expect(gate).toHaveLength(d.cells!.length);

  // удар с обратной стороны не засчитан
  const back = { x: s.poi.x - d.nx! * CELL, y: s.poi.y - d.ny! * CELL };
  let once = true;
  const locked = run(r, stage, 0.1, idle(), () => {
    if (once) damageProp(world, gate[0], 1e9, 0, back.x, back.y);
    once = false;
  });
  expect(locked).toContain('shortcut:gateLocked');
  expect(world.props.filter((q) => q.kind === 'gate')).toHaveLength(gate.length);

  const latch = { x: s.poi.x + d.nx! * CELL, y: s.poi.y + d.ny! * CELL };
  once = true;
  const opened = run(r, stage, 0.1, idle(), () => {
    if (once) damageProp(world, gate[0], P.shortcut.hp, 0, latch.x, latch.y);
    once = false;
  });
  expect(opened).toContain('shortcut:gateOpen');
  expect(world.props.some((q) => q.kind === 'gate' && q.poi === s.poi.id)).toBe(false);
  expect(closed - keyToDoor()).toBeGreaterThanOrEqual(P.shortcut.minSaving);
  expect(closed - keyToDoor()).toBe(d.saving);
});

// Мины: наступил — мина пищит и взрывается чуть позже; урон не смертельный, поле редеет.
test('pois_mine_beeps_then_explodes_and_never_kills_outright', () => {
  const { run: r, stage, s } = cityWith('mines', 2);
  const { world } = stage;
  teleport(stage, s.poi.data.spots![0]);
  const hp: number[] = [];
  let blasts = 0;
  const out: CityEvent[] = [];
  const seen: string[] = [];
  for (let tick = 0; tick < 1.5 / STEP; tick++) {
    step(world, idle(), STEP);
    blasts += world.events.filter((e) => e.type === 'explosion').length;
    out.length = 0;
    stepCityRun(r, stage, STEP, out);
    for (const e of out) if (e.type === 'poi') seen.push(e.what);
    hp.push(world.player.hp);
  }
  expect(seen[0]).toBe('mine');
  expect(s.gone[0]).toBe(true);
  // телеграф: первые полсекунды после писка урона нет
  expect(hp[Math.floor((P.mines.fuse - 0.1) / STEP)]).toBe(world.player.maxHp);
  expect(blasts).toBeGreaterThanOrEqual(1);
  expect(world.player.hp).toBeLessThan(world.player.maxHp);
  expect(world.player.alive).toBe(true);
});

// Автомат удачи: ставка списывается, без очков не крутится, число попыток ограничено.
test('pois_roulette_takes_points_and_gives_an_outcome', () => {
  const { run: r, stage, s } = cityWith('roulette', 1);
  const { world } = stage;
  teleport(stage, s.poi.approach);
  const out: CityEvent[] = [];
  // далеко от автомата E ничего не делает
  world.player.x += 10 * CELL;
  expect(usePoi(r, world, stage.pois, out)).toBe(false);
  const spot = beside(stage, s.poi);
  teleport(stage, spot);
  expect(usePoi(r, world, stage.pois, out)).toBe(true);
  expect(out.map((e) => (e.type === 'poi' ? e.what : ''))).toEqual(['spinPoor']);

  const cost = rouletteCost(r);
  r.stake = cost * 10;
  const outcomes: string[] = [];
  for (let spin = 0; spin < P.roulette.spins; spin++) {
    const before = r.stake;
    out.length = 0;
    expect(usePoi(r, world, stage.pois, out)).toBe(true);
    expect(r.stake).toBe(before - cost);
    // пока барабан крутится, второй раз не нажать
    expect(usePoi(r, world, stage.pois, out)).toBe(false);
    const seen = run(r, stage, P.roulette.spinSeconds + 0.2).filter((e) => e.startsWith('roulette:spinResult'));
    expect(seen).toHaveLength(1);
    outcomes.push(seen[0].split(':')[2]);
  }
  for (const o of outcomes) expect(ROULETTE).toContain(o);
  expect(s.state).toBe('done');
  expect(usePoi(r, world, stage.pois, out)).toBe(false);
});

// Курьер не нападает, а убегает; убил — посылка рассыпается припасами и очками.
test('pois_courier_flees_and_drops_the_parcel', () => {
  const { run: r, stage, s } = cityWith('courier', 1);
  const { world } = stage;
  const post = s.poi;
  // курьер появляется на посту, когда игрок недалеко
  teleport(stage, post.approach);
  const first = run(r, stage, 0.2);
  const z = world.zombies.find((q) => q.id === s.ids[0])!;
  expect(z?.flee).toBeDefined();
  // подходим на три клетки
  const { arena } = stage.plan;
  const cellAt = (q: { x: number; y: number }): number => Math.floor(q.y / CELL) * arena.w + Math.floor(q.x / CELL);
  const toPost = tracePath(bfs(arena.solid, arena.w, [cellAt(post)]), arena.w, cellAt(post.approach));
  const near = toPost[toPost.length - 4];
  world.player.x = ((near % arena.w) + 0.5) * CELL;
  world.player.y = (Math.floor(near / arena.w) + 0.5) * CELL;
  const d0 = Math.hypot(z.x - world.player.x, z.y - world.player.y);
  const seen = [...first, ...run(r, stage, 3)];
  // табличка с правилом — раньше, чем сообщение о побеге
  const fled = seen.findIndex((e) => e.startsWith('courier:courierFlee'));
  expect(fled).toBeGreaterThan(seen.indexOf('courier:enter'));
  expect(seen).toContain('courier:enter');
  expect(Math.hypot(z.x - world.player.x, z.y - world.player.y)).toBeGreaterThan(d0);
  expect(world.player.hp).toBe(world.player.maxHp);
  expect(worldProblems(world)).toEqual([]);

  const pickups = world.pickups.length;
  const score = r.stake;
  let once = true;
  const dead = run(r, stage, 0.1, idle(), () => {
    if (once) damageZombie(world, z, 1e9, 'uzi', 0, 0);
    once = false;
  });
  expect(dead).toContain('courier:courierDead');
  expect(world.pickups.length).toBe(pickups + P.courier.loot.length);
  expect(r.stake).toBeGreaterThan(score);
});

// Сирена: растяжка поднимает тревогу окружения; разбитая будка её гасит.
test('pois_siren_tripwire_raises_alarm_and_smashing_the_box_stops_it', () => {
  const { run: r, stage, s } = cityWith('siren', 3);
  const { world } = stage;
  const c = s.poi.data.cells![0];
  teleport(stage, { x: (c.cx + 0.5) * CELL, y: (c.cy + 0.5) * CELL });
  expect(run(r, stage, 0.2)).toContain('siren:sirenOn');
  expect(r.alarm).toBeGreaterThan(P.siren.seconds - 1);
  expect(stage.pois.siren).toBe(true);
  expect(world.zombies.length).toBeGreaterThan(0);

  const box = world.props.find((q) => q.kind === 'siren' && q.poi === s.poi.id)!;
  let once = true;
  const seen = run(r, stage, 0.2, idle(), () => {
    if (once) damageProp(world, box, 1e9, 0, world.player.x, world.player.y);
    once = false;
  });
  expect(seen).toContain('siren:sirenOff:smashed');
  expect(r.alarm).toBeLessThanOrEqual(0);
  expect(stage.pois.siren).toBe(false);
});
