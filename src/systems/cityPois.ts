import { CELL } from '../core/config';
import cityJson from '../data/tuning/city.json';
import type { CityPlan } from './cityGen';
import type { Poi, PoiKind } from './cityGen/pois';
import type { CityEvent, CityRun } from './cityRun';
import { awardCityPoints } from './cityScoring';
import { isSolidAt, rayHit, rayWall, setSolid } from './collision';
import { spawnPickup } from './drops';
import { removeProp, slowAt, spawnProp } from './props';
import type { PickupKind, PropKind, World, Zombie, ZombieKind } from './types';
import { composeWave, levelHpMul } from './waves';
import { spawnZombie } from './zombies';

/** Числа мест интереса; панель настройки правит этот же объект */
const T = cityJson.pois;

export type PoiWhat =
  | 'enter'
  | 'ambushShut'
  | 'ambushOpen'
  | 'fuse'
  | 'vaultOpen'
  | 'nestSpawn'
  | 'nestDead'
  | 'gateOpen'
  | 'gateLocked'
  | 'sirenOn'
  | 'sirenOff'
  | 'mine'
  | 'spin'
  | 'spinPoor'
  | 'spinResult'
  | 'courierFlee'
  | 'courierDead'
  | 'wardenDead'
  | 'lantern';

export type RouletteOutcome = 'shells' | 'uziAmmo' | 'medkit' | 'clown' | 'jackpot' | 'nothing';
/** Порядок фиксирован: от него зависит исход на одно и то же число RNG */
export const ROULETTE: readonly RouletteOutcome[] = ['shells', 'uziAmmo', 'medkit', 'clown', 'jackpot', 'nothing'];

/** Событие места: points — очки (со знаком: ставка рулетки отрицательная), detail — вариант подписи или исход */
export interface PoiEvent {
  type: 'poi';
  id: number;
  kind: PoiKind;
  what: PoiWhat;
  x: number;
  y: number;
  points: number;
  detail: string;
}

export interface PoiState {
  poi: Poi;
  /** подпись места уже показана */
  seen: boolean;
  state: 'idle' | 'active' | 'done';
  timer: number;
  /** id зомби, рождённых местом: пачка засады, выводок гнезда, курьер, вахтёр */
  ids: number[];
  /** сколько сделано: сломано предохранителей, прокручено раз */
  count: number;
  /** мины и фонари: какие уже сработали или взяты */
  gone: boolean[];
}

export interface CityPois {
  list: PoiState[];
  /** с света от фонаря */
  lantern: number;
  /** игрок в тёмном квартале без фонаря */
  dark: boolean;
  /** засада захлопнута: окружение не подбрасывает зомби */
  lockdown: boolean;
  /** воет сирена */
  siren: boolean;
  /** игрок в луже */
  slimed: boolean;
  /** сколько пачек зомби окружению выдать вне очереди (сирена) */
  burst: number;
  gateToast: number;
}

const cellOf = (v: number): number => Math.floor(v / CELL);
const d2 = (a: { x: number; y: number }, b: { x: number; y: number }): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Ставит тела и припасы мест в мир города */
export function createCityPois(world: World, plan: CityPlan): CityPois {
  const list: PoiState[] = [];
  const crateHp = world.tuning.crates.hp;
  for (const poi of plan.pois) {
    const d = poi.data;
    const s: PoiState = { poi, seen: false, state: 'idle', timer: 0, ids: [], count: 0, gone: [] };
    const props = (kind: PropKind, at: { x: number; y: number }[], hp: number): void => {
      for (const q of at) spawnProp(world, kind, poi.id, q.x, q.y, hp);
    };
    const centre = (c: { cx: number; cy: number }): { x: number; y: number } => ({
      x: (c.cx + 0.5) * CELL,
      y: (c.cy + 0.5) * CELL,
    });
    switch (poi.kind) {
      case 'barrels':
        props('barrel', d.spots!, T.barrels.hp);
        break;
      case 'nest':
        props('nest', [poi], crateHp * T.nest.hpMul);
        s.timer = T.nest.interval / 4;
        break;
      case 'vault':
        props('cage', d.cells!.map(centre), Infinity);
        props('fuse', d.spots!, T.vault.fuseHp);
        break;
      case 'roulette':
        props('slot', [poi], Infinity);
        break;
      case 'siren':
        props('siren', d.spots!, T.siren.hp);
        break;
      case 'shortcut':
        for (const c of d.cells!) {
          const q = centre(c);
          spawnProp(world, 'gate', poi.id, q.x, q.y, T.shortcut.hp, { nx: d.nx!, ny: d.ny! });
        }
        break;
      case 'slime':
        for (const b of d.blobs!) world.slowZones.push({ x: b.x, y: b.y, r: b.r, mul: T.slime.mul });
        break;
      case 'ambush':
      case 'dark':
        for (const l of d.loot!) spawnPickup(world, l.kind, l.x, l.y);
        break;
    }
    list.push(s);
  }
  // одиночные бочки на улицах: ничьи (poi -1), взрываются тем же путём, что и бочки склада
  for (const b of plan.barrels) spawnProp(world, 'barrel', -1, b.x, b.y, T.barrels.hp);
  return { list, lantern: 0, dark: false, lockdown: false, siren: false, slimed: false, burst: 0, gateToast: 0 };
}

/** Следующий зомби города: состав по правилам волн арены, три «волны» уровня по кругу */
export function popKind(run: CityRun, world: World): ZombieKind {
  if (run.queue.length === 0) {
    const wave = composeWave(run.level, run.refills++ % run.waves.wavesPerLevel, run.waves, world.rng);
    for (const k of wave) run.queue.push(k);
  }
  return run.queue.pop()!;
}

function spawnScaled(run: CityRun, world: World, kind: ZombieKind, x: number, y: number, hpMul = 1): Zombie {
  const z = spawnZombie(world, kind, x, y);
  z.maxHp = Math.round(z.maxHp * levelHpMul(run.level, run.waves) * hpMul);
  z.hp = z.maxHp;
  return z;
}

function emit(out: CityEvent[], s: PoiState, what: PoiWhat, points = 0, detail = '', at: { x: number; y: number } = s.poi): void {
  out.push({ type: 'poi', id: s.poi.id, kind: s.poi.kind, what, x: at.x, y: at.y, points, detail });
}

/** Центр свободной клетки рядом с (x, y), ближайшей к toward; null — всё занято */
function freeNear(world: World, x: number, y: number, toward: { x: number; y: number }): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  for (let oy = -1; oy <= 1; oy++)
    for (let ox = -1; ox <= 1; ox++) {
      const q = { x: (cellOf(x) + ox + 0.5) * CELL, y: (cellOf(y) + oy + 0.5) * CELL };
      if ((ox || oy) && !isSolidAt(world.arena, q.x, q.y) && (!best || d2(q, toward) < d2(best, toward))) best = q;
    }
  return best;
}

/** Припасы кучкой вокруг точки: по свободным соседним клеткам, а не в стену */
function dropLoot(world: World, kinds: string[], x: number, y: number): void {
  kinds.forEach((kind, n) => {
    const a = (n / kinds.length) * Math.PI * 2;
    const qx = x + Math.cos(a) * 9;
    const qy = y + Math.sin(a) * 9;
    const free = !isSolidAt(world.arena, qx, qy);
    spawnPickup(world, kind as PickupKind, free ? qx : x, free ? qy : y);
  });
}

/** Место видно из точки игрока: луч упирается только в само место */
function sees(world: World, s: PoiState, at: { x: number; y: number } = s.poi): boolean {
  const p = world.player;
  if (rayWall(world.arena, p.x, p.y, at.x, at.y) > 1) return true;
  return rayHit.cx === cellOf(at.x) && rayHit.cy === cellOf(at.y);
}

function setDoors(world: World, poi: Poi, shut: boolean): void {
  for (const c of poi.data.cells!) setSolid(world.arena, c.cx, c.cy, shut);
  world.flow.cell = -1;
}

function shutAmbush(run: CityRun, world: World, s: PoiState, out: CityEvent[]): void {
  const A = T.ambush;
  const p = world.player;
  setDoors(world, s.poi, true);
  const spots = s.poi.data.spots!.slice().sort((a, b) => d2(b, p) - d2(a, p));
  const far = spots.filter((q) => d2(q, p) >= A.spawnMinDist * A.spawnMinDist);
  const from = far.length ? far : spots;
  const n = Math.min(A.packMax, A.pack + A.packPerLevel * (run.level - 1));
  for (let i = 0; i < n && from.length; i++) {
    const q = from[i % from.length];
    s.ids.push(spawnScaled(run, world, popKind(run, world), q.x, q.y).id);
  }
  s.state = 'active';
  s.timer = A.seconds;
  emit(out, s, 'ambushShut');
}

function rollRoulette(world: World): RouletteOutcome {
  const weights = T.roulette.weights;
  let total = 0;
  for (const o of ROULETTE) total += Math.max(0, weights[o]);
  let roll = world.rng.next() * total;
  for (const o of ROULETTE) {
    roll -= Math.max(0, weights[o]);
    if (roll < 0) return o;
  }
  return ROULETTE[0];
}

/** Цена одного прокрута: растёт с номером города, как и сами очки */
export function rouletteCost(run: CityRun): number {
  return Math.round(T.roulette.cost * run.level);
}

/** Автомат удачи, у которого стоит игрок и который ещё крутится; null — рядом такого нет */
export function rouletteInRange(pois: CityPois, p: { x: number; y: number }): PoiState | null {
  for (const s of pois.list)
    if (s.poi.kind === 'roulette' && s.state !== 'done' && d2(s.poi, p) <= T.roulette.range * T.roulette.range) return s;
  return null;
}

/** E у автомата удачи: ставка списывается из оплаты груза сразу, исход — когда барабан остановится. true — нажатие потрачено */
export function usePoi(run: CityRun, world: World, pois: CityPois, out: CityEvent[]): boolean {
  const s = rouletteInRange(pois, world.player);
  if (!s || s.state !== 'idle' || !world.player.alive) return false;
  const cost = rouletteCost(run);
  if (run.stake < cost) {
    emit(out, s, 'spinPoor', cost);
    return true;
  }
  run.stake -= cost;
  s.count++;
  s.state = 'active';
  s.timer = T.roulette.spinSeconds;
  emit(out, s, 'spin', -cost);
  return true;
}

function finishSpin(run: CityRun, world: World, s: PoiState, out: CityEvent[]): void {
  const R = T.roulette;
  const p = world.player;
  const o = rollRoulette(world);
  const at = freeNear(world, s.poi.x, s.poi.y, p) ?? p;
  let points = 0;
  if (o === 'jackpot') {
    points = rouletteCost(run) * R.jackpotMul;
    run.stake += points;
    out.push({ type: 'scored', points, score: run.stake });
  } else if (o === 'clown') {
    // ярмарка: клоунов больше
    const clowns = R.clowns + (run.weather === 'fair' ? run.tuning.weather.fair.clownsAdd : 0);
    for (let i = 0; i < clowns; i++) spawnScaled(run, world, 'runner', at.x + (i - 1) * 3, at.y + ((i % 2) * 2 - 1) * 3);
  } else if (o !== 'nothing') spawnPickup(world, o, at.x, at.y);
  s.state = s.count >= R.spins ? 'done' : 'idle';
  emit(out, s, 'spinResult', points, o, at);
}

function onBroken(run: CityRun, world: World, s: PoiState, kind: PropKind, out: CityEvent[]): void {
  const poi = s.poi;
  if (kind === 'nest') {
    s.state = 'done';
    emit(out, s, 'nestDead', awardCityPoints(run, world, T.nest.score, out));
  } else if (kind === 'fuse') {
    const n = poi.data.spots!.length;
    s.count++;
    run.alarm = Math.max(run.alarm, T.vault.alarmSeconds);
    emit(out, s, 'fuse', 0, `${s.count}/${n}`);
    if (s.count < n) return;
    for (const c of world.props.filter((q) => q.poi === poi.id && q.kind === 'cage')) removeProp(world, c);
    for (const l of poi.data.loot!) spawnPickup(world, l.kind, l.x, l.y);
    s.state = 'done';
    emit(out, s, 'vaultOpen', awardCityPoints(run, world, T.vault.score, out));
  } else if (kind === 'gate') {
    for (const c of world.props.filter((q) => q.poi === poi.id)) removeProp(world, c);
    s.state = 'done';
    emit(out, s, 'gateOpen', awardCityPoints(run, world, T.shortcut.score, out));
  } else if (kind === 'siren') {
    // выключенная сирена — тишина: тревога, которую она подняла, гаснет
    const howling = s.state === 'active';
    if (howling) run.alarm = 0;
    s.state = 'done';
    emit(out, s, 'sirenOff', awardCityPoints(run, world, T.siren.score, out), howling ? 'smashed' : 'disarmed');
  }
}

function onZombieDied(run: CityRun, world: World, pois: CityPois, id: number, x: number, y: number, out: CityEvent[]): void {
  for (const s of pois.list) {
    const i = s.ids.indexOf(id);
    if (i < 0) continue;
    s.ids.splice(i, 1);
    const kind = s.poi.kind;
    if (kind !== 'courier' && kind !== 'warden') continue;
    s.state = 'done';
    dropLoot(world, T[kind].loot, x, y);
    emit(out, s, kind === 'courier' ? 'courierDead' : 'wardenDead', awardCityPoints(run, world, T[kind].score, out), '', { x, y });
  }
}

/**
 * Правила мест интереса. Раз в шаг после шага мира, пока идёт поиск: читает world.events.
 * budget — сколько «стоимости» зомби окружение держит сейчас: гнездо не плодит сверх полутора бюджетов.
 */
export function stepCityPois(run: CityRun, world: World, pois: CityPois, dt: number, budget: number, out: CityEvent[]): void {
  const p = world.player;
  if (pois.gateToast > 0) pois.gateToast -= dt;
  for (let i = 0; i < world.events.length; i++) {
    const e = world.events[i];
    // ничьё тело (одиночная бочка, рубильник) места не меняет
    if (e.type === 'propBroken' && e.poi >= 0) onBroken(run, world, pois.list[e.poi], e.kind, out);
    else if (e.type === 'zombieDied') onZombieDied(run, world, pois, e.id, e.x, e.y, out);
    else if (e.type === 'propHit' && e.blocked && e.kind === 'gate' && pois.gateToast <= 0) {
      pois.gateToast = 2.5;
      emit(out, pois.list[e.poi], 'gateLocked');
    }
  }

  pois.dark = pois.lockdown = pois.siren = false;
  if (pois.lantern > 0) pois.lantern = Math.max(0, pois.lantern - dt);
  pois.slimed = world.slowZones.length > 0 && slowAt(world, p.x, p.y) < 1;
  const pcx = cellOf(p.x);
  const pcy = cellOf(p.y);
  const notice = T.noticeDist * CELL;

  for (const s of pois.list) {
    const poi = s.poi;
    const r = poi.rect;
    // зазор до зоны места в клетках: 0 — игрок внутри
    const gap = Math.max(r.cx - pcx, pcx - (r.cx + r.w - 1), r.cy - pcy, pcy - (r.cy + r.h - 1), 0);
    let near = gap <= T.noticeDist && d2(p, poi) <= (notice + 3 * CELL) ** 2 && sees(world, s);
    let detail = '';

    switch (poi.kind) {
      case 'mines': {
        if (s.state === 'done' || d2(p, poi) > T.mines.activeDist ** 2) break;
        const spots = poi.data.spots!;
        const trig2 = T.mines.trigger * T.mines.trigger;
        let left = 0;
        for (let k = 0; k < spots.length; k++) {
          if (s.gone[k]) continue;
          const m = spots[k];
          let hit = p.alive && d2(p, m) <= trig2;
          for (let j = 0; !hit && j < world.zombies.length; j++) hit = d2(world.zombies[j], m) <= trig2;
          if (!hit) {
            left++;
            continue;
          }
          // мина пищит и взрывается как граната: кто бежит — успеет
          s.gone[k] = true;
          world.grenades.push({ id: world.nextId++, x: m.x, y: m.y, fuse: T.mines.fuse });
          emit(out, s, 'mine', 0, '', m);
        }
        if (left === 0) s.state = 'done';
        break;
      }
      case 'nest': {
        const N = T.nest;
        if (s.state !== 'idle' || d2(p, poi) > N.range * N.range) break;
        s.timer -= dt;
        if (s.timer > 0) break;
        s.timer = N.interval;
        s.ids = s.ids.filter((id) => world.zombies.some((z) => z.id === id));
        let cost = 0;
        for (const z of world.zombies) cost += run.waves.cost[z.kind];
        const at = freeNear(world, poi.x, poi.y, p);
        if (s.ids.length >= N.cap || cost >= budget * N.budgetMul || !at) break;
        s.ids.push(spawnScaled(run, world, world.rng.pick(N.kinds) as ZombieKind, at.x, at.y).id);
        emit(out, s, 'nestSpawn', 0, '', at);
        break;
      }
      case 'ambush': {
        near = gap <= 1;
        if (s.state === 'idle') {
          const deep = pcx >= r.cx + 2 && pcx < r.cx + r.w - 2 && pcy >= r.cy + 2 && pcy < r.cy + r.h - 2;
          if (deep && p.alive) shutAmbush(run, world, s, out);
        } else if (s.state === 'active') {
          pois.lockdown = true;
          s.timer -= dt;
          if (s.ids.length && !world.zombies.some((z) => s.ids.includes(z.id))) s.ids.length = 0;
          if (s.ids.length === 0 || s.timer <= 0) {
            setDoors(world, poi, false);
            s.state = 'done';
            emit(out, s, 'ambushOpen', awardCityPoints(run, world, T.ambush.score, out));
          }
        }
        break;
      }
      case 'roulette':
        if (s.state === 'active' && (s.timer -= dt) <= 0) finishSpin(run, world, s, out);
        break;
      case 'courier':
      case 'warden': {
        near = false;
        if (s.state === 'done') break;
        const C = T[poi.kind];
        if (s.state === 'idle') {
          if (d2(p, poi) > C.wake * C.wake) break;
          const courier = poi.kind === 'courier';
          const z = spawnScaled(run, world, courier ? 'runner' : 'fatty', poi.x, poi.y, C.hpMul);
          if (courier) z.flee = { dist: T.courier.alert, speed: world.tuning.player.speed * T.courier.speedMul, on: false };
          s.ids = [z.id];
          s.state = 'active';
          break;
        }
        const z = world.zombies.find((q) => q.id === s.ids[0]);
        if (!z) {
          // окружение убрало его как далёкого: вернётся на пост
          s.state = 'idle';
          s.ids.length = 0;
          break;
        }
        near = d2(p, z) <= notice * notice && sees(world, s, z);
        if (z.flee?.on && s.count === 0) {
          s.count = 1;
          // побежал раньше, чем игрок его разглядел: сначала табличка с правилом, она и объяснит
          const first = !s.seen;
          if (first) {
            s.seen = true;
            emit(out, s, 'enter');
          }
          emit(out, s, 'courierFlee', 0, first ? 'first' : '', z);
        }
        break;
      }
      case 'siren':
        if (s.state === 'idle') {
          if (!p.alive || !poi.data.cells!.some((c) => c.cx === pcx && c.cy === pcy)) break;
          s.state = 'active';
          s.timer = T.siren.seconds;
          run.alarm = Math.max(run.alarm, T.siren.seconds);
          pois.burst++;
          emit(out, s, 'sirenOn');
        } else if (s.state === 'active') {
          pois.siren = true;
          if ((s.timer -= dt) <= 0) {
            s.state = 'done';
            emit(out, s, 'sirenOff', 0, 'expired');
          }
        }
        break;
      case 'dark': {
        near = gap === 0;
        if (near && pois.lantern <= 0) pois.dark = true;
        const reach = world.tuning.drops.pickupRadius + p.r;
        poi.data.spots!.forEach((q, k) => {
          if (s.gone[k] || !p.alive || d2(p, q) > reach * reach) return;
          s.gone[k] = true;
          pois.lantern = T.dark.lanternSeconds;
          pois.dark = false;
          emit(out, s, 'lantern', 0, '', q);
        });
        break;
      }
      case 'shortcut':
        // с какой стороны подошёл: со стороны засова подпись другая
        if ((p.x - poi.x) * poi.data.nx! + (p.y - poi.y) * poi.data.ny! < 0) detail = 'Back';
        break;
    }

    if (!near || s.seen || s.state === 'done') continue;
    s.seen = true;
    emit(out, s, 'enter', 0, detail);
    if (poi.kind === 'slime') {
      // у лужи дежурят плевуны: вязнешь — они плюют
      const n = Math.min(T.slime.spittersMax, 1 + Math.floor((run.level - 1) / T.slime.levelsPerSpitter));
      const far = poi.data.spots!.slice().sort((a, b) => d2(b, p) - d2(a, p));
      for (const q of far.slice(0, n)) s.ids.push(spawnScaled(run, world, 'spitter', q.x, q.y).id);
    }
  }
}
