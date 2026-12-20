import { expect, test } from 'vitest';
import { STEP } from '../src/core/config';
import {
  CARGO,
  cargoLoss,
  cargoPct,
  deliveryPay,
  stepCargo,
  type CargoHit,
  type CargoTuning,
} from '../src/systems/cargo';
import {
  createCityRun,
  deliverCargo,
  enterCity,
  loadCityRunTuning,
  startSearch,
  stepCityRun,
  type CityEvent,
} from '../src/systems/cityRun';
import { loadDealsTuning } from '../src/systems/deals';
import { createRun, loadRunTuning, stepRun, type RunEvent } from '../src/systems/run';
import { createDirector, loadWavesTuning } from '../src/systems/waves';
import { createArena, createWorld, loadTuning, spawnZombie, step, type Input, type World } from '../src/systems/world';

/** Числа примеров не зависят от файла настроек: формула проверяется на своих */
const T: CargoTuning = { share: 0.2, backMul: 3, backArcDeg: 120, min: 0.1, intactAt: 0.9, intactMul: 1.25 };

function hurt(world: World, dmg: number, x: number, y: number): void {
  world.events.push({ type: 'playerHurt', dmg, x, y, hp: world.player.hp });
}

// Удар в рюкзак мнёт груз сильнее; груз не мнётся ниже min и не уходит в минус; событие на каждый удар.
test('cargo_dents_from_hits_more_from_behind_and_never_below_min', () => {
  const world = createWorld({ seed: 1, arena: createArena(20, 12), tuning: loadTuning(), playerX: 100, playerY: 100 });
  world.player.angle = 0; // смотрит вправо: спина — слева
  const out: CargoHit[] = [];
  // спереди и сбоку — share, в спину — share × backMul
  expect(cargoLoss(10, 100, 100, 0, 110, 100, T)).toEqual({ loss: 0.02, back: false });
  expect(cargoLoss(10, 100, 100, 0, 100, 110, T)).toEqual({ loss: 0.02, back: false });
  expect(cargoLoss(10, 100, 100, 0, 90, 100, T).back).toBe(true);
  expect(cargoLoss(10, 100, 100, 0, 90, 100, T).loss).toBeCloseTo(0.06);
  // край спины: 50° от затылка — спина, 70° — уже бок
  const at = (deg: number): boolean =>
    cargoLoss(10, 0, 0, 0, Math.cos(Math.PI - (deg * Math.PI) / 180), Math.sin(Math.PI - (deg * Math.PI) / 180), T)
      .back;
  expect(at(50)).toBe(true);
  expect(at(70)).toBe(false);

  hurt(world, 10, 110, 100);
  hurt(world, 10, 90, 100);
  let cargo = stepCargo(1, world, out, T);
  expect(cargo).toBeCloseTo(0.92);
  expect(out.map((e) => e.back)).toEqual([false, true]);
  expect(cargoPct(cargo)).toBe(92);

  world.events.length = 0;
  for (let i = 0; i < 40; i++) hurt(world, 25, 90, 100);
  cargo = stepCargo(cargo, world, out, T);
  expect(cargo).toBe(T.min);
  expect(cargoPct(cargo)).toBe(10);
  // без нижней границы — ровно ноль, не минус
  expect(stepCargo(0.05, world, [], { ...T, min: 0 })).toBe(0);
  // со стороны min груз не «чинится»: ниже min он уже не мнётся, но и не растёт
  expect(stepCargo(0.05, world, [], T)).toBe(0.05);
});

// Оплата = к оплате × сохранность в целых процентах HUD; от intactAt — премия.
test('cargo_pay_is_stake_times_cargo_with_bonus_from_threshold', () => {
  expect(deliveryPay(4200, 0.87, T)).toBe(3654);
  expect(deliveryPay(4200, 0.8999, T)).toBe(3738); // в HUD 89% — без премии
  expect(deliveryPay(4200, 0.9, T)).toBe(4725); // 90% — премия ×1.25
  expect(deliveryPay(4200, 0.95, T)).toBe(4988);
  expect(deliveryPay(4200, 1, T)).toBe(5250);
  expect(deliveryPay(0, 1, T)).toBe(0);
  // с настройками игры: целый груз платит больше помятого, помятый — меньше, чем к оплате
  expect(deliveryPay(1000, 1)).toBeGreaterThan(1000);
  expect(deliveryPay(1000, CARGO.intactAt - 0.01)).toBeLessThan(1000);
});

// «Арена»: настоящий удар зомби в спину мнёт груз, забег это видит; одинаковый сид — одинаковый груз.
test('cargo_arena_zombie_hit_in_the_back_dents_run_cargo_deterministically', () => {
  const play = (): { cargo: number; hits: RunEvent[] } => {
    const world = createWorld({
      seed: 3,
      arena: createArena(30, 20),
      tuning: loadTuning(),
      playerX: 200,
      playerY: 160,
    });
    const run = createRun(loadRunTuning());
    const dir = createDirector(world, 1, loadWavesTuning());
    // директора волн не шагаем: на арене только этот зомби
    spawnZombie(world, 'shambler', 188, 160); // за спиной: игрок целится вправо
    const input: Input = { moveX: 0, moveY: 0, aimX: 400, aimY: 160, fire: false, weapon: null };
    const out: RunEvent[] = [];
    for (let i = 0; i < 120 && run.cargo === 1; i++) {
      step(world, input, STEP);
      stepRun(run, world, dir, { x: -100, y: -100, r: 1 }, STEP, out);
    }
    return { cargo: run.cargo, hits: out.filter((e) => e.type === 'cargoHit') };
  };
  const a = play();
  const dmg = loadTuning().zombies.shambler.damage;
  expect(a.hits).toHaveLength(1);
  expect(a.hits[0]).toMatchObject({ type: 'cargoHit', back: true });
  expect(a.cargo).toBeCloseTo(1 - (dmg * CARGO.share * CARGO.backMul) / 100);
  expect(play()).toEqual(a);
});

// «Города»: оплата копится за груз города; вручение платит к оплате × сохранность, смерть сжигает только груз этого города.
test('cargo_city_delivery_pays_stake_times_cargo_and_death_burns_only_this_city', () => {
  const run = createCityRun(5, loadCityRunTuning(), loadWavesTuning(), 2);
  const stage = enterCity(run, loadTuning(), loadDealsTuning(), null);
  startSearch(run);
  const { world } = stage;
  const out: CityEvent[] = [];
  world.events.push({ type: 'zombieDied', id: 1, kind: 'runner', x: 0, y: 0, by: 'uzi', angle: 0 });
  stepCityRun(run, stage, STEP, out);
  const stake = world.tuning.zombies.runner.score * 2;
  expect(run.stake).toBe(stake);
  expect(run.score).toBe(0);

  run.cargo = 0.5;
  const d = deliverCargo(run);
  expect(d).toEqual({
    type: 'cityCleared',
    level: 2,
    score: Math.round(stake * 0.5),
    stake,
    cargo: 50,
    pay: Math.round(stake * 0.5),
    premium: false,
  });
  expect(run).toMatchObject({ score: d.pay, stake: 0, phase: 'cleared', cleared: 1 });

  // следующий город: груз новый и целый, выплаченное остаётся, смерть сжигает только новую оплату
  run.level++;
  const next = enterCity(run, loadTuning(), loadDealsTuning(), world.player);
  startSearch(run);
  expect(run.cargo).toBe(1);
  next.world.events.push({ type: 'zombieDied', id: 2, kind: 'shambler', x: 0, y: 0, by: 'uzi', angle: 0 });
  stepCityRun(run, next, STEP, out);
  const lost = run.stake;
  expect(lost).toBeGreaterThan(0);
  next.world.events.length = 0;
  next.world.player.alive = false;
  stepCityRun(run, next, STEP, out);
  expect(out.at(-1)).toEqual({ type: 'died', level: 3, score: d.pay, lost });
  expect(run.score).toBe(d.pay);
});
