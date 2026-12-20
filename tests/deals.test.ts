import { expect, test } from 'vitest';
import { STEP } from '../src/core/config';
import { acceptDeal, applyDeals, createOffer, loadDealsTuning, noMods } from '../src/systems/deals';
import { createRun, loadRunTuning, stepRun, type RunEvent } from '../src/systems/run';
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
} from '../src/systems/world';
import { damageZombie } from '../src/systems/zombies';

const T = loadDealsTuning();
const idle = (): Input => ({ moveX: 0, moveY: 0, aimX: 300, aimY: 160, fire: false, weapon: null });

function worldWith(...deals: string[]): World {
  const w = createWorld({ seed: 5, arena: createArena(34, 20), tuning: loadTuning(), playerX: 200, playerY: 160 });
  applyDeals(w.mods, deals, T);
  return w;
}

test('each_deal_changes_its_numbers_in_the_sim', () => {
  const base = loadTuning();

  // Двустволка: дробин вдвое больше, пауза дольше
  let w = worldWith('doubleBarrel');
  step(w, { ...idle(), weapon: 'shotgun' }, STEP);
  step(w, { ...idle(), fire: true }, STEP);
  expect(w.bullets).toHaveLength(base.weapons.shotgun.pellets * 2);
  expect(w.player.cooldowns.shotgun).toBeGreaterThan(base.weapons.shotgun.cooldown * 1.4);

  // Диета: быстрее, потолок здоровья ниже
  w = worldWith('diet');
  step(w, { ...idle(), moveX: 1 }, STEP);
  expect(w.player.x - 200).toBeCloseTo(base.player.speed * 1.2 * STEP, 6);
  expect(w.player.maxHp).toBe(base.player.hp - 30);
  expect(w.player.hp).toBe(base.player.hp - 30);

  // Жадность: очки ×1.5, аптечка лечит вдвое меньше
  w = worldWith('greed');
  const run = createRun(loadRunTuning());
  const z = spawnZombie(w, 'shambler', 300, 160);
  damageZombie(w, z, 999, 'uzi', 0, 0);
  const out: RunEvent[] = [];
  stepRun(run, w, createDirector(w, 1, loadWavesTuning()), { x: 40, y: 40, r: 8 }, STEP, out);
  expect(run.atStake).toBe(base.zombies.shambler.score * 1.5);
  w.player.hp = 40;
  spawnPickup(w, 'medkit', w.player.x, w.player.y);
  step(w, idle(), STEP);
  expect(w.player.hp).toBe(40 + base.drops.medkitHeal / 2);

  // Берсерк: монтировка бьёт вдвое, патронов в подборе вдвое меньше
  w = worldWith('berserk');
  const fat = spawnZombie(w, 'fatty', 222, 160);
  w.tuning.zombies.fatty.speed = 0;
  for (let i = 0; i < 12; i++) step(w, { ...idle(), fire: i === 0 }, STEP);
  expect(fat.hp).toBe(base.zombies.fatty.hp - base.weapons.crowbar.damage * 2);
  spawnPickup(w, 'shells', w.player.x, w.player.y);
  step(w, idle(), STEP);
  expect(w.player.ammo.shells).toBe(base.weapons.shotgun.startAmmo + base.drops.shells / 2);

  // Громкий: узи-подбор вдвое больше, зомби быстрее
  w = worldWith('loud');
  spawnPickup(w, 'uziAmmo', w.player.x, w.player.y);
  step(w, idle(), STEP);
  expect(w.player.ammo.uzi).toBe(base.weapons.uzi.startAmmo + base.drops.uziAmmo * 2);
  const runner = spawnZombie(w, 'runner', 320, 160);
  step(w, idle(), STEP);
  expect(320 - runner.x).toBeCloseTo(base.zombies.runner.speed * 1.15 * STEP, 6);
});

test('deals_reset_on_new_run_and_leave_tuning_untouched', () => {
  const run = createRun(loadRunTuning());
  const offer = createOffer({ x: 0, y: 0 }, 7, 3, run.deals, T);
  expect(acceptDeal(offer, run.deals)).toBe(true);
  expect(acceptDeal(offer, run.deals)).toBe(false);
  const w = worldWith(...run.deals);
  expect(w.mods).not.toEqual(noMods());
  for (let i = 0; i < 30; i++) step(w, { ...idle(), fire: true }, STEP);
  expect(w.tuning).toEqual(loadTuning());

  const fresh = createRun(loadRunTuning());
  expect(fresh.deals).toEqual([]);
  expect(applyDeals(w.mods, fresh.deals, T)).toEqual(noMods());
});

test('offer_is_seeded_and_never_repeats_taken_deals', () => {
  const ids = Object.keys(T.pool);
  expect(ids).toHaveLength(5);
  expect(createOffer({ x: 0, y: 0 }, 7, 3, [], T).id).toBe(createOffer({ x: 0, y: 0 }, 7, 3, [], T).id);
  const taken: string[] = [];
  for (let level = 3; taken.length < ids.length; level++) {
    const offer = createOffer({ x: 0, y: 0 }, 7, level, taken, T);
    expect(taken).not.toContain(offer.id);
    expect(acceptDeal(offer, taken)).toBe(true);
  }
  expect([...taken].sort()).toEqual([...ids].sort());
  expect(createOffer({ x: 0, y: 0 }, 7, 99, taken, T).id).toBeNull();
});
