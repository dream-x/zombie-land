import { scoreLimit } from '../core/scoreLimits';
import { CELL } from '../core/config';
import cityRunJson from '../data/tuning/cityRun.json';
import { mixSeed } from './arenaGen/grid';
import { acceptContract, settleContract, trackContract, type Contract, type Offer } from './contracts';
import { spawnBoss } from './boss';
import { generateBoss, type BossSpec } from './bossGen';
import { generateCity, type CityPlan, type GoalKind, type WeatherKind } from './cityGen';
import { createCityPois, popKind, stepCityPois, type CityPois, type PoiEvent } from './cityPois';
import { applyUpgrades, kitFor, stackMods, type Upgrades } from './cityUpgrades';
import { awardCityPoints } from './cityScoring';
import { isSolidAt, rayWall, setSolid } from './collision';
import { spawnCrate } from './crates';
import { cargoIntact, cargoPct, deliveryPay, stepCargo, type CargoHit } from './cargo';
import { applyDeals, createOffer, type DealOffer, type DealsTuning } from './deals';
import { createDecoy } from './decoy';
import { UNREACHED } from './flow';
import { spawnPickup } from './drops';
import { addPuddle, spawnProp } from './props';
import type { Difficulty } from './difficulty';
import { createStreak, streakKill, tickStreak, type Streak } from './streak';
import type { Mods, Player, Tuning, World, ZombieKind } from './types';
import { levelHpMul, levelSpeedMul, type WavesTuning } from './waves';
import { createWorld } from './world';
import { spawnZombie } from './zombies';

export type CityRunTuning = typeof cityRunJson;
export type CityPhase = 'briefing' | 'search' | 'bossFight' | 'cleared' | 'closed' | 'dead';

/** Ход цели города: какие части сделаны, где носитель и его ключ */
export interface GoalState {
  kind: GoalKind;
  done: boolean[];
  /** id живого носителя; -1 — не вышел (игрок далеко) или убит */
  carrier: number;
  /** куда выпал ключ носителя; null — ещё у него */
  drop: { x: number; y: number } | null;
  /** носитель уже убегал: подсказка — один раз */
  fled: boolean;
  /** с до новой точки, куда бредёт носитель */
  wander: number;
  /** id тел-рубильников по порядку частей */
  props: number[];
}

/** Поход по городам: один сид, level растёт. Чистое состояние, без Phaser. */
export interface CityRun {
  seed: number;
  /** номер текущего города с 1 */
  level: number;
  phase: CityPhase;
  contract: Contract | null;
  /** Подряд оплаченных особых доставок. Обычная доставка обнуляет серию. */
  chain: number;
  completedContracts: number;
  orderBonuses: number;
  hasKey: boolean;
  /** дверь зала открыта ключом; после входа игрока снова заперта (sealed) */
  doorOpen: boolean;
  sealed: boolean;
  /** выплачено за доставленные грузы за весь маршрут: это рекорд */
  score: number;
  /** оплата за груз этого города: копится от убийств, целей и мест, выплачивается при вручении, сгорает при смерти */
  stake: number;
  /** сохранность груза этого города 0..1; новый город — новый груз */
  cargo: number;
  kills: number;
  /** сколько городов пройдено (босс убит) */
  cleared: number;
  /** с в текущем городе (без брифинга) и за весь поход */
  time: number;
  totalTime: number;
  /** id взятых сделок: живут весь поход */
  deals: string[];
  /** прокачка между городами: id → уровень, живёт весь поход */
  upgrades: Upgrades;
  goal: GoalState;
  /** отладка &goal=: цель каждого города задана, а не от сида */
  forceGoal: GoalKind | null;
  weather: WeatherKind;
  /** отладка &weather= */
  forceWeather: WeatherKind | null;
  rainTimer: number;
  /** серия убийств: множитель очков за зомби */
  streak: Streak;
  prevBoss: BossSpec | undefined;
  // директор окружения
  spawnTimer: number;
  alarm: number;
  /** шум выстрелов: копится, гаснет; порог — орда слышит */
  noise: number;
  /** с короткой тревоги от шума: слабее тревоги ключа и не перебивает её */
  noiseAlarm: number;
  /** с до того, как шум снова сможет поднять тревогу */
  noiseCooldown: number;
  queue: ZombieKind[];
  refills: number;
  lockedCooldown: number;
  tuning: CityRunTuning;
  waves: WavesTuning;
}

export type CityEvent =
  | { type: 'dealAccepted'; index: number }
  | { type: 'keyTaken' }
  /** часть цели сделана, но не последняя: половинка, рубильник, носитель упал */
  | { type: 'goalPart'; done: number; total: number; x: number; y: number }
  | { type: 'carrierFlee'; x: number; y: number }
  | { type: 'doorOpened' }
  | { type: 'doorLocked' }
  | { type: 'bossSpawned' }
  | { type: 'bossDefeated'; points: number }
  /** груз вручён: stake — к оплате, cargo — сохранность в %, pay — выплата (с премией), score — всего выплачено */
  | { type: 'cityCleared'; level: number; score: number; stake: number; cargo: number; pay: number; premium: boolean }
  /** score — всего выплачено за маршрут; lost — оплата груза этого города, сгоревшая вместе с ним */
  | { type: 'died'; level: number; score: number; lost: number }
  /** выстрелы услышали: короткая тревога */
  | { type: 'heard' }
  | PoiEvent
  | CargoHit
  /** score — сколько теперь к оплате за груз этого города */
  | { type: 'scored'; points: number; score: number };

/** Всё, что собрано для одного города */
export interface CityStage {
  plan: CityPlan;
  world: World;
  boss: BossSpec;
  offers: DealOffer[];
  /** состояние мест интереса этого города */
  pois: CityPois;
}

export function loadCityRunTuning(): CityRunTuning {
  return structuredClone(cityRunJson);
}

export function createCityRun(seed: number, tuning: CityRunTuning, waves: WavesTuning, level = 1): CityRun {
  return {
    seed: seed >>> 0,
    level: Math.max(1, Math.floor(level)),
    phase: 'briefing',
    contract: null,
    chain: 0,
    completedContracts: 0,
    orderBonuses: 0,
    hasKey: false,
    doorOpen: false,
    sealed: false,
    score: 0,
    stake: 0,
    cargo: 1,
    kills: 0,
    cleared: 0,
    time: 0,
    totalTime: 0,
    deals: [],
    upgrades: {},
    goal: { kind: 'key', done: [], carrier: -1, drop: null, fled: false, wander: 0, props: [] },
    forceGoal: null,
    weather: 'clear',
    forceWeather: null,
    rainTimer: 0,
    streak: createStreak(),
    prevBoss: undefined,
    spawnTimer: 0,
    alarm: 0,
    noise: 0,
    noiseAlarm: 0,
    noiseCooldown: 0,
    queue: [],
    refills: 0,
    lockedCooldown: 0,
    tuning,
    waves,
  };
}

/**
 * Город текущего level: план, мир с находками, ящиками и автоматами, спецификация босса.
 * Состав босса берётся от сида города (сид похода + level), иначе шасси ходили бы по кругу из двух.
 * carry — игрок прошлого города: здоровье, патроны и оружие переезжают. difficulty — на весь город (по умолчанию «норма»).
 */
export function enterCity(
  run: CityRun,
  tuning: Tuning,
  dealsT: DealsTuning,
  carry: Player | null,
  difficulty?: Difficulty,
): CityStage {
  const plan = generateCity(run.seed, run.level, run.forceGoal ?? undefined, run.forceWeather ?? undefined);
  run.weather = plan.weather;
  run.rainTimer = run.tuning.weather.rain.every;
  run.streak = createStreak();
  const world = createWorld({
    seed: mixSeed(run.seed, run.level, 0x77),
    arena: plan.arena,
    tuning,
    playerX: plan.playerStart.x,
    playerY: plan.playerStart.y,
    difficulty,
  });
  world.decoy = createDecoy();
  world.zombieSpeedMul = levelSpeedMul(run.level, run.waves);
  for (const p of plan.pickups) spawnPickup(world, p.kind, p.x, p.y);
  for (const c of plan.crates) spawnCrate(world, c.x, c.y);
  const pois = createCityPois(world, plan);
  // припасы у порога зала: видны через запертую дверь, без них босса пришлось бы ковырять монтировкой
  const out = doorOut(plan);
  const inner = doorSpot(plan, -1.5);
  for (let k = 0; k < run.tuning.hallSupplies; k++)
    for (const side of [1, -1]) {
      const along = side * (k + 2.5) * CELL;
      const x = inner.x + out.y * along;
      const y = inner.y + out.x * along;
      if (!isSolidAt(plan.arena, x, y)) spawnPickup(world, side > 0 ? 'shells' : 'uziAmmo', x, y);
    }
  const offers: DealOffer[] = [];
  const seen = run.deals.slice();
  plan.deals.forEach((d, i) => {
    // автомат — тело: клетка под ним непроходима; второй автомат не повторяет первый
    setSolid(plan.arena, Math.floor(d.x / CELL), Math.floor(d.y / CELL));
    const offer = createOffer(d, run.seed, run.level * 16 + i, seen, dealsT);
    if (offer.id) seen.push(offer.id);
    offers.push(offer);
  });
  applyRunMods(world, run, dealsT);
  const p = world.player;
  // потолок здоровья — уже со сделками и прокачкой: иначе «Паёк» срезался бы до базовой сотни
  p.maxHp = Math.max(1, tuning.player.hp + world.mods.maxHpAdd);
  p.hp = Math.min(p.maxHp, carry ? carry.hp : p.maxHp);
  if (carry) {
    p.ammo.shells = carry.ammo.shells;
    p.ammo.uzi = carry.ammo.uzi;
    p.weapon = carry.weapon;
  }
  // «Подъёмные»: припасы кольцом вокруг старта (вокруг старта генератор держит 3×3 свободных клеток)
  kitFor(run.upgrades).forEach((kind, i) => {
    const a = (i / 8) * Math.PI * 2;
    const x = p.x + Math.round(Math.cos(a)) * CELL;
    const y = p.y + Math.round(Math.sin(a)) * CELL;
    spawnPickup(world, kind, isSolidAt(plan.arena, x, y) ? p.x : x, isSolidAt(plan.arena, x, y) ? p.y : y);
  });
  const boss = generateBoss(mixSeed(run.seed, run.level, 0xb055), run.level, run.prevBoss, tuning.boss);
  run.goal = {
    kind: plan.goal,
    done: plan.parts.map(() => false),
    carrier: -1,
    drop: null,
    fled: false,
    wander: 0,
    // рубильник не ломается: бесконечная прочность, удар только «щёлкает»
    props:
      plan.goal === 'switches' ? plan.parts.map((q) => spawnProp(world, 'switch', -1, q.x, q.y, Infinity)!.id) : [],
  };

  run.phase = 'briefing';
  run.contract = null;
  run.hasKey = run.doorOpen = run.sealed = false;
  // новый адрес — новый груз: целый, оплата с нуля
  run.stake = 0;
  run.cargo = 1;
  run.time = 0;
  run.spawnTimer = run.tuning.director.interval;
  run.alarm = run.noise = run.noiseAlarm = run.noiseCooldown = 0;
  run.queue.length = 0;
  run.refills = 0;
  run.lockedCooldown = 0;
  return { plan, world, boss, offers, pois };
}

/** Слои сделок и прокачки поверх tuning: пересчёт с нуля, правки панели действуют сразу */
export function applyRunMods(world: World, run: CityRun, dealsT: DealsTuning): void {
  applyDeals(world.mods, run.deals, dealsT);
  applyUpgrades(world.mods, run.upgrades);
  const weather = (run.tuning.weather.mods as Partial<Record<WeatherKind, Partial<Mods>>>)[run.weather];
  if (weather) stackMods(world.mods, weather);
}

/** Брифинг прочитан: город оживает */
/** Сколько частей цели сделано: для строки задачи «1/3» */
export function goalProgress(run: CityRun): { done: number; total: number } {
  return { done: run.goal.done.filter(Boolean).length, total: run.goal.done.length };
}

export function startSearch(run: CityRun, offer?: Offer): void {
  if (run.phase !== 'briefing') return;
  run.contract = offer ? acceptContract(offer) : null;
  run.phase = 'search';
}

/** Плакат итога закрыт: передышка и следующий номер города. Сцена после этого зовёт enterCity. */
export function nextCity(run: CityRun, stage: CityStage): void {
  const p = stage.world.player;
  if (p.alive) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * run.tuning.healOnClear);
  // патроны пополняются так же, как здоровье: иначе к плевунам игрок приходит с пустыми стволами
  const w = stage.world.tuning.weapons;
  const uziMax = Math.round(w.uzi.maxAmmo * stage.world.mods.uziMaxAmmo);
  const add = run.tuning.ammoOnClear;
  p.ammo.shells = Math.min(w.shotgun.maxAmmo, p.ammo.shells + Math.round(w.shotgun.maxAmmo * add));
  p.ammo.uzi = Math.min(uziMax, p.ammo.uzi + Math.round(uziMax * add));
  run.prevBoss = stage.boss;
  run.level++;
}

/** Единичный вектор из зала наружу через дверь */
export function doorOut(plan: CityPlan): { x: number; y: number } {
  const b = plan.bossArena;
  const c = plan.bossDoor.cells[0];
  if (c.cy < b.cy) return { x: 0, y: -1 };
  if (c.cy >= b.cy + b.h) return { x: 0, y: 1 };
  return c.cx < b.cx ? { x: -1, y: 0 } : { x: 1, y: 0 };
}

/** Точка в cells клетках от двери: > 0 — снаружи на улице, < 0 — внутри зала */
export function doorSpot(plan: CityPlan, cells: number): { x: number; y: number } {
  const o = doorOut(plan);
  return { x: plan.bossDoor.x + o.x * cells * CELL, y: plan.bossDoor.y + o.y * cells * CELL };
}

/** Точка в зале босса: pad < 0 — вместе со стенами и порогом (по умолчанию), pad > 0 — глубже стен на pad px */
export function inHall(plan: CityPlan, x: number, y: number, pad = -2 * CELL): boolean {
  const b = plan.bossArena;
  return (
    x >= b.cx * CELL + pad && y >= b.cy * CELL + pad && x <= (b.cx + b.w) * CELL - pad && y <= (b.cy + b.h) * CELL - pad
  );
}

export function setDoor(world: World, plan: CityPlan, open: boolean): void {
  for (const c of plan.bossDoor.cells) setSolid(plan.arena, c.cx, c.cy, !open);
  // поле пути посчитано для старых стен
  world.flow.cell = -1;
}

/** Сколько «стоимости» зомби директор держит вокруг игрока */
export function cityBudget(run: CityRun): number {
  const B = run.tuning.director.budget;
  const minutes = Math.min(B.minutesCap, run.time / 60);
  const base = Math.min(B.max, B.base + B.perLevel * (run.level - 1) + B.perMinute * minutes);
  // тревога ключа, сирены, склада сильнее тревоги от шума
  if (run.alarm > 0) return base * run.tuning.director.alarm.budgetMul;
  return run.noiseAlarm > 0 ? base * run.tuning.noise.alarm.budgetMul : base;
}

/** Вид уже ходит по городам этого номера по правилам волн: квартал не приводит толстяков и плевунов раньше срока */
export function kindUnlocked(kind: ZombieKind, level: number, waves: WavesTuning): boolean {
  const c = waves.composition;
  if (kind === 'fatty') return level >= c.fatty.fromLevel;
  if (kind === 'spitter') return level >= c.spitter.fromLevel;
  // бегуны приходят уже в последней «волне» первого города
  if (kind === 'runner') return level >= c.runner.fromLevel || c.runner.introShare > 0;
  return true;
}

/** Любимый вид толпы квартала, в котором стоит точка; null — улица или вид ещё не открыт */
export function districtCrowd(run: CityRun, plan: CityPlan, x: number, y: number): ZombieKind | null {
  const cx = x / CELL;
  const cy = y / CELL;
  const d = plan.districts.find(
    (q) => cx >= q.rect.cx && cy >= q.rect.cy && cx < q.rect.cx + q.rect.w && cy < q.rect.cy + q.rect.h,
  );
  const kind = d && (run.tuning.director.flavour.kinds as Record<string, ZombieKind | undefined>)[d.kind];
  return kind && kindUnlocked(kind, run.level, run.waves) ? kind : null;
}

export function zombieCost(world: World, waves: WavesTuning): number {
  let n = 0;
  for (const z of world.zombies) n += waves.cost[z.kind];
  return n;
}

const zones: number[] = [];

/** Пачка зомби в одной точке спавна за экраном; false — подходящей точки нет */
function spawnBatch(run: CityRun, world: World, plan: CityPlan): boolean {
  const D = run.tuning.director;
  const { player, rng, arena, flow } = world;
  zones.length = 0;
  let fallback = -1;
  let fallbackPath = UNREACHED;
  for (let i = 0; i < plan.spawnZones.length; i++) {
    const z = plan.spawnZones[i];
    const d2 = (z.x - player.x) ** 2 + (z.y - player.y) ** 2;
    if (d2 < D.spawnMin * D.spawnMin || d2 > D.spawnMax * D.spawnMax || inHall(plan, z.x, z.y)) continue;
    const cell = Math.floor(z.y / CELL) * arena.w + Math.floor(z.x / CELL);
    const path = arena.solid[cell] ? UNREACHED : flow.dist[cell];
    if (path === UNREACHED) continue;
    if (path <= D.maxPathCells) zones.push(i);
    else if (path < fallbackPath) {
      fallback = i;
      fallbackPath = path;
    }
  }
  const pick = zones.length ? zones[rng.int(0, zones.length - 1)] : fallback;
  if (pick < 0) return false;
  const zone = plan.spawnZones[pick];
  const hpMul = levelHpMul(run.level, run.waves);
  const n = rng.int(D.batchMin, D.batchMax);
  // толпа квартала: половина пачки — его любимый вид (в среднем ровно share, нечётная пачка решается броском)
  const crowd = districtCrowd(run, plan, zone.x, zone.y);
  const local = crowd ? Math.floor(n * D.flavour.share + rng.next()) : 0;
  for (let k = 0; k < n; k++) {
    const kind = crowd && k < local ? crowd : popKind(run, world);
    const z = spawnZombie(world, kind, zone.x + (rng.next() * 2 - 1) * 6, zone.y + (rng.next() * 2 - 1) * 6);
    z.maxHp = Math.round(z.maxHp * hpMul);
    z.hp = z.maxHp;
  }
  return true;
}

/** Директор окружения: зомби живут вокруг игрока. Далёкие исчезают без очков и дропа. */
function stepDirector(run: CityRun, world: World, plan: CityPlan, dt: number): void {
  const D = run.tuning.director;
  const p = world.player;
  if (run.alarm > 0) run.alarm -= dt;
  if (run.noiseAlarm > 0) run.noiseAlarm -= dt;
  run.spawnTimer -= dt;
  if (run.spawnTimer > 0) return;
  run.spawnTimer +=
    (D.interval * (run.alarm > 0 || run.noiseAlarm > 0 ? D.alarm.intervalMul : 1)) / world.difficulty.spawn;

  const far2 = D.despawnDist * D.despawnDist;
  const zs = world.zombies;
  let n = 0;
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i];
    // носитель ключа далеко не исчезает: его ищут
    if ((z.x - p.x) ** 2 + (z.y - p.y) ** 2 <= far2 || z.id === run.goal.carrier) zs[n++] = z;
  }
  zs.length = n;

  // в зале босса и у его порога окружение молчит
  if (inHall(plan, p.x, p.y)) return;
  if (zombieCost(world, run.waves) < cityBudget(run)) spawnBatch(run, world, plan);
}

/** Часть цели сделана: событие для подсказки, если она не последняя (носитель упал — всегда: ключ ещё поднять) */
function partDone(run: CityRun, i: number, at: { x: number; y: number }, out: CityEvent[]): void {
  run.goal.done[i] = true;
  const { done, total } = goalProgress(run);
  if (done < total || run.goal.kind === 'carrier') out.push({ type: 'goalPart', done, total, x: at.x, y: at.y });
}

/** Носитель ключа: выходит, когда игрок близко; бродит по кварталу, убегает; убит — ключ на земле */
function stepCarrier(run: CityRun, stage: CityStage, dt: number, out: CityEvent[]): void {
  const { plan, world } = stage;
  const g = run.goal;
  const C = run.tuning.goals.carrier;
  const p = world.player;
  const home = plan.parts[0];
  for (const e of world.events)
    if (e.type === 'zombieDied' && e.id === g.carrier) {
      g.carrier = -1;
      g.drop = { x: e.x, y: e.y };
      awardCityPoints(run, world, C.score, out);
      partDone(run, 0, e, out);
      return;
    }
  if (g.carrier < 0) {
    if ((p.x - home.x) ** 2 + (p.y - home.y) ** 2 > C.wake * C.wake) return;
    const z = spawnZombie(world, C.kind as ZombieKind, home.x, home.y);
    z.maxHp = z.hp = Math.round(z.maxHp * levelHpMul(run.level, run.waves) * C.hpMul);
    const speed = world.tuning.player.speed;
    z.flee = { dist: C.alert, speed: speed * C.speedMul, on: false, to: { ...home }, walk: speed * C.walkMul };
    g.carrier = z.id;
    g.wander = C.wanderSeconds;
    return;
  }
  const z = world.zombies.find((q) => q.id === g.carrier);
  if (!z?.flee) {
    g.carrier = -1;
    return;
  }
  if (z.flee.on && !g.fled) {
    g.fled = true;
    out.push({ type: 'carrierFlee', x: z.x, y: z.y });
  }
  // бродит: новая точка в своём квартале, видная с места, — по таймеру или когда дошёл
  const to = z.flee.to!;
  g.wander -= dt;
  if (z.flee.on || (g.wander > 0 && (z.x - to.x) ** 2 + (z.y - to.y) ** 2 > 16)) return;
  g.wander = C.wanderSeconds;
  const r = plan.districts[home.district]?.rect ?? { cx: 0, cy: 0, w: plan.arena.w, h: plan.arena.h };
  const R = C.wanderCells * CELL;
  for (let tries = 8; tries > 0; tries--) {
    const x = Math.max(r.cx + 1, Math.min(r.cx + r.w - 1, Math.floor((z.x + (world.rng.next() * 2 - 1) * R) / CELL)));
    const y = Math.max(r.cy + 1, Math.min(r.cy + r.h - 1, Math.floor((z.y + (world.rng.next() * 2 - 1) * R) / CELL)));
    const tx = (x + 0.5) * CELL;
    const ty = (y + 0.5) * CELL;
    if (isSolidAt(world.arena, tx, ty) || rayWall(world.arena, z.x, z.y, tx, ty) <= 1) continue;
    to.x = tx;
    to.y = ty;
    return;
  }
}

/** Дождь: у игрока то и дело набегают лужи слизи, вязнут все; растут и сохнут они в шаге мира */
function stepRain(run: CityRun, world: World, plan: CityPlan, dt: number): void {
  const R = run.tuning.weather.rain;
  if (run.weather !== 'rain' || run.phase !== 'search' || (run.rainTimer -= dt) > 0) return;
  run.rainTimer = R.every;
  if (world.puddles.length >= R.max) return;
  const { rng } = world;
  const p = world.player;
  for (let tries = 6; tries > 0; tries--) {
    const a = rng.next() * Math.PI * 2;
    const d = R.near[0] + rng.next() * (R.near[1] - R.near[0]);
    const x = p.x + Math.cos(a) * d;
    const y = p.y + Math.sin(a) * d;
    if (x < CELL || y < CELL || x > (plan.arena.w - 1) * CELL || y > (plan.arena.h - 1) * CELL) continue;
    if (isSolidAt(plan.arena, x, y) || inHall(plan, x, y, 0)) continue;
    const r = R.r[0] + rng.next() * (R.r[1] - R.r[0]);
    addPuddle(world, x, y, r, R.life[0] + rng.next() * (R.life[1] - R.life[0]), R.mul, R.grow);
    return;
  }
}

/** Орда слышит: выстрелы копят шум, шум гаснет; порог — короткая тревога. Монтировка бесшумна */
function stepNoise(run: CityRun, stage: CityStage, dt: number, out: CityEvent[]): void {
  const N = run.tuning.noise;
  const { plan, world } = stage;
  const p = world.player;
  if (run.noiseCooldown > 0) run.noiseCooldown -= dt;
  let noise = run.noise - N.decay * dt;
  for (const e of world.events) if (e.type === 'shot') noise += N.perShot[e.weapon];
  // выше порога не копится: отложенная тревога ждёт нового выстрела, а не срабатывает от старых
  run.noise = Math.max(0, Math.min(N.threshold, noise));
  if (run.noise < N.threshold || run.noiseCooldown > 0) return;
  // идёт тревога длиннее (ключ, сирена) — её не укорачиваем и не подменяем; в засаде и у зала окружение молчит
  if (run.alarm >= N.alarm.seconds || stage.pois.lockdown || inHall(plan, p.x, p.y)) return;
  run.noise = 0;
  run.noiseCooldown = N.cooldown;
  run.noiseAlarm = N.alarm.seconds;
  out.push({ type: 'heard' });
  for (let i = 0; i < N.alarm.burst; i++) spawnBatch(run, world, plan);
}

/** Ход цели за шаг; true — цель выполнена, дверь открывается */
function stepGoal(run: CityRun, stage: CityStage, dt: number, out: CityEvent[]): boolean {
  const { plan, world } = stage;
  const g = run.goal;
  const p = world.player;
  const reach = p.r + run.tuning.keyRadius;
  const near = (q: { x: number; y: number }): boolean => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 <= reach * reach;
  switch (g.kind) {
    case 'key':
      if (near(plan.key)) g.done[0] = true;
      break;
    case 'halves':
      plan.parts.forEach((q, i) => {
        if (!g.done[i] && near(q)) partDone(run, i, q, out);
      });
      break;
    case 'carrier':
      stepCarrier(run, stage, dt, out);
      return !!g.drop && near(g.drop);
    case 'switches': {
      // щёлкает только монтировка: пули и взрывы рубильник не включают
      const swing = p.weapon === 'crowbar' && p.swing > 0;
      for (const e of world.events) {
        if (e.type !== 'propHit' || e.kind !== 'switch' || !swing) continue;
        const i = g.props.indexOf(e.id);
        if (i < 0 || g.done[i]) continue;
        const prop = world.props.find((q) => q.id === e.id);
        if (prop) prop.on = true;
        awardCityPoints(run, world, run.tuning.goals.switches.score, out);
        partDone(run, i, e, out);
        // каждый рубильник будит округу
        for (let k = 0; k < run.tuning.goals.switches.batches; k++) spawnBatch(run, world, plan);
      }
      break;
    }
  }
  return g.done.length > 0 && g.done.every(Boolean);
}

/** Получатель (босс) лёг — груз вручён: оплата × сохранность (+ премия) уходит в выплаченное, город сдан */
export function deliverCargo(run: CityRun): Extract<CityEvent, { type: 'cityCleared' }> {
  const stake = run.stake;
  const room = scoreLimit('city', run.level) - run.score;
  const base = Math.min(deliveryPay(stake, run.cargo), room);
  const bonus = run.contract ? settleContract(run.contract, cargoPct(run.cargo), base, room - base) : 0;
  if (run.contract?.status === 'met') {
    run.chain++;
    run.completedContracts++;
    run.orderBonuses += bonus;
  } else run.chain = 0;
  const pay = base + bonus;
  run.score += pay;
  run.stake = 0;
  run.phase = 'cleared';
  run.cleared++;
  return {
    type: 'cityCleared',
    level: run.level,
    score: run.score,
    stake,
    cargo: cargoPct(run.cargo),
    pay,
    premium: cargoIntact(run.cargo),
  };
}

export function closeShift(run: CityRun): boolean {
  if (run.phase !== 'cleared') return false;
  run.phase = 'closed';
  return true;
}

/** Раз в фиксированный шаг ПОСЛЕ шага мира: читает world.events этого шага */
export function stepCityRun(run: CityRun, stage: CityStage, dt: number, out: CityEvent[]): void {
  if (run.phase === 'briefing' || run.phase === 'dead' || run.phase === 'closed') return;
  const { plan, world } = stage;
  const T = run.tuning;
  const p = world.player;
  run.time += dt;
  run.totalTime += dt;

  let bossDown = false;
  tickStreak(run.streak, dt);
  for (let i = 0; i < world.events.length; i++) {
    const e = world.events[i];
    let raw = 0;
    if (e.type === 'zombieDied') {
      // серия умножает только очки за зомби: босс, ящик и цель — по номеру города
      raw = world.tuning.zombies[e.kind].score * streakKill(run.streak);
      run.kills++;
    } else if (e.type === 'crateOpened') raw = e.points;
    else if (e.type === 'bossDied') {
      raw = e.score;
      bossDown ||= e.final;
    }
    const points = awardCityPoints(run, world, raw, out);
    if (e.type === 'bossDied' && e.final) out.push({ type: 'bossDefeated', points });
  }

  if (run.phase === 'cleared') {
    // итог уже решён: недобитая мина не должна отменить победу
    p.invuln = Math.max(p.invuln, 1);
    return;
  }
  // удары этого шага мнут груз
  run.cargo = stepCargo(run.cargo, world, out);
  if (!p.alive) {
    world.decoy = null;
    run.phase = 'dead';
    out.push({ type: 'died', level: run.level, score: run.score, lost: run.stake });
    return;
  }
  const entering = run.phase === 'search' && run.hasKey && inHall(plan, p.x, p.y, T.hallEntryDepth);
  if (run.contract) trackContract(run.contract, world.events, run.time, cargoPct(run.cargo), entering);
  if (run.phase === 'bossFight') {
    if (bossDown) {
      // Следующий шаг мира обрабатывает мины и выстрелы раньше stepCityRun.
      p.invuln = Math.max(p.invuln, 1);
      world.zombies.length = 0;
      out.push(deliverCargo(run));
    }
    return;
  }

  stepRain(run, world, plan, dt);
  // места интереса: их правила, сирена зовёт пачки вне очереди
  const pois = stage.pois;
  stepCityPois(run, world, pois, dt, cityBudget(run), out);
  for (; pois.burst > 0; pois.burst--) spawnBatch(run, world, plan);

  // поиск: цель города, дверь, вход в зал
  if (!run.hasKey) {
    if (stepGoal(run, stage, dt, out)) {
      run.hasKey = run.doorOpen = true;
      setDoor(world, plan, true);
      run.alarm = T.director.alarm.seconds;
      out.push({ type: 'keyTaken' }, { type: 'doorOpened' });
      // тревога: всплеск сразу, потом директор спавнит чаще и больше
      for (let i = 0; i < T.director.alarm.burst; i++) spawnBatch(run, world, plan);
    } else {
      run.lockedCooldown -= dt;
      const d = plan.bossDoor;
      if (run.lockedCooldown <= 0 && (p.x - d.x) ** 2 + (p.y - d.y) ** 2 <= T.doorLockedDist * T.doorLockedDist) {
        run.lockedCooldown = T.doorLockedCooldown;
        out.push({ type: 'doorLocked' });
      }
    }
  } else if (entering) {
    // дверь закрывается за игроком: город в зал не идёт, босс из зала не выходит
    run.doorOpen = false;
    run.sealed = true;
    world.decoy = null;
    setDoor(world, plan, false);
    const zs = world.zombies;
    let n = 0;
    for (let i = 0; i < zs.length; i++) if (inHall(plan, zs[i].x, zs[i].y, zs[i].r)) zs[n++] = zs[i];
    zs.length = n;
    spawnBoss(world, stage.boss, plan.bossArena.center.x, plan.bossArena.center.y);
    run.phase = 'bossFight';
    out.push({ type: 'bossSpawned' });
    return;
  }
  stepNoise(run, stage, dt, out);
  // засада захлопнута: окружение ждёт снаружи и не копит толпу у дверей
  if (!pois.lockdown) stepDirector(run, world, plan, dt);
}
