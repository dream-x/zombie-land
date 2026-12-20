import { expect, test } from 'vitest';
import { STEP } from '../src/core/config';
import { createCityRun, enterCity, loadCityRunTuning, nextCity } from '../src/systems/cityRun';
import {
  applyUpgrades,
  canTake,
  offerUpgrades,
  parseUpgrades,
  takeUpgrade,
  UPGRADES,
  type Upgrades,
} from '../src/systems/cityUpgrades';
import { loadDealsTuning, noMods } from '../src/systems/deals';
import { loadWavesTuning } from '../src/systems/waves';
import { createArena, createWorld, loadTuning, spawnZombie, step, type Input } from '../src/systems/world';

const ids = Object.keys(UPGRADES.bank);

// Выбор после города: тот же поход и город — те же три разных; на пределе не предлагается.
test('cityUpgrades_offer_is_deterministic_three_distinct_and_skips_capped', () => {
  const seen = new Set<string>();
  for (let level = 1; level <= 8; level++) {
    const a = offerUpgrades(14, level, {});
    expect(a).toEqual(offerUpgrades(14, level, {}));
    expect(new Set(a).size).toBe(3);
    seen.add(a.join(','));
  }
  // от города к городу набор меняется
  expect(seen.size).toBeGreaterThan(4);

  const capped: Upgrades = Object.fromEntries(ids.slice(0, -2).map((id) => [id, UPGRADES.bank[id].max]));
  for (let level = 1; level <= 5; level++) {
    const offer = offerUpgrades(3, level, capped);
    expect(offer.sort()).toEqual(ids.slice(-2).sort());
  }
  const all: Upgrades = Object.fromEntries(ids.map((id) => [id, UPGRADES.bank[id].max]));
  expect(offerUpgrades(3, 1, all)).toEqual([]);
});

// Уровни: складываются до предела, дальше взять нельзя; чужой id не берётся.
test('cityUpgrades_take_stacks_until_cap_then_refuses', () => {
  const ups: Upgrades = {};
  const max = UPGRADES.bank.reach.max;
  for (let i = 0; i < max; i++) expect(takeUpgrade(ups, 'reach', null)).toBe(true);
  expect(ups.reach).toBe(max);
  expect(canTake(ups, 'reach')).toBe(false);
  expect(takeUpgrade(ups, 'reach', null)).toBe(false);
  expect(takeUpgrade(ups, 'nope', null)).toBe(false);
  expect(ups.reach).toBe(max);
  expect(parseUpgrades('reach:9, hp:2 ,nope:1,speed')).toEqual({ reach: max, hp: 2, speed: 1 });
});

// Без прокачки слой нейтрален: арена и её снимок боя не меняются. С прокачкой — числа из банка.
test('cityUpgrades_apply_is_neutral_when_empty_and_stacks_per_level', () => {
  expect(applyUpgrades(noMods(), {})).toEqual(noMods());
  const b = UPGRADES.bank;
  const m = applyUpgrades(noMods(), { hp: 2, reach: 3, guard: 1, pump: 2 });
  expect(m.maxHpAdd).toBe(b.hp.mods!.maxHpAdd! * 2);
  expect(m.crowbarRange).toBeCloseTo(b.reach.mods!.crowbarRange! ** 3, 9);
  expect(m.crowbarArc).toBeCloseTo(b.reach.mods!.crowbarArc! ** 3, 9);
  expect(m.crowbarGuard).toBe(b.guard.mods!.crowbarGuard);
  expect(m.shotgunCooldown).toBeCloseTo(b.pump.mods!.shotgunCooldown! ** 2, 9);
  expect(m.crowbarDamage).toBe(1);
});

// Длинная монтировка достаёт зомби, до которого обычная не дотягивается.
test('cityUpgrades_reach_extends_crowbar_hit', () => {
  const swing = (ups: Upgrades): number => {
    const world = createWorld({ seed: 5, arena: createArena(20, 10), tuning: loadTuning(), playerX: 80, playerY: 80 });
    applyUpgrades(world.mods, ups);
    world.zombieSpeedMul = 0;
    const z = spawnZombie(world, 'fatty', 0, 80);
    z.x = 80 + world.tuning.weapons.crowbar.range + z.r + 3;
    const hp = z.hp;
    const input: Input = { moveX: 0, moveY: 0, aimX: z.x, aimY: z.y, fire: true, weapon: 'crowbar' };
    for (let i = 0; i < 20; i++) step(world, input, STEP);
    return hp - z.hp;
  };
  expect(swing({})).toBe(0);
  expect(swing({ reach: 1 })).toBeGreaterThan(0);
});

// Прокачка живёт весь поход: следующий город строится уже с ней; «Паёк» лечит и поднимает потолок.
test('cityUpgrades_persist_into_next_city_with_hp_kit_and_mods', () => {
  const T = loadTuning();
  const dealsT = loadDealsTuning();
  const run = createCityRun(14, loadCityRunTuning(), loadWavesTuning(), 1);
  const first = enterCity(run, T, dealsT, null);
  const p = first.world.player;
  expect(p.hp).toBe(T.player.hp);

  expect(takeUpgrade(run.upgrades, 'hp', p)).toBe(true);
  expect(takeUpgrade(run.upgrades, 'kit', p)).toBe(true);
  expect(takeUpgrade(run.upgrades, 'speed', p)).toBe(true);
  expect(p.hp).toBe(T.player.hp + UPGRADES.bank.hp.heal!);

  nextCity(run, first);
  const second = enterCity(run, T, dealsT, p);
  const add = UPGRADES.bank.hp.mods!.maxHpAdd!;
  expect(second.world.player.maxHp).toBe(T.player.hp + add);
  expect(second.world.player.hp).toBe(T.player.hp + add);
  expect(second.world.mods.playerSpeed).toBeCloseTo(UPGRADES.bank.speed.mods!.playerSpeed!, 9);

  // «Подъёмные»: те же находки, что без них, плюс набор у старта
  const plain = createCityRun(14, loadCityRunTuning(), loadWavesTuning(), 2);
  const bare = enterCity(plain, T, dealsT, null);
  expect(second.world.pickups.length - bare.world.pickups.length).toBe(UPGRADES.bank.kit.kit!.length);

  // и третий город — всё ещё с ними
  nextCity(run, second);
  const third = enterCity(run, T, dealsT, second.world.player);
  expect(third.world.player.maxHp).toBe(T.player.hp + add);
  expect(run.upgrades).toEqual({ hp: 1, kit: 1, speed: 1 });
});
