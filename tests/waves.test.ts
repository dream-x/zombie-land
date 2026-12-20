import { expect, test } from 'vitest';
import { createRng } from '../src/core/rng';
import { composeWave, levelHpMul, levelSpeedMul, loadWavesTuning, waveBudget } from '../src/systems/waves';
import type { ZombieKind } from '../src/systems/world';

const tuning = loadWavesTuning();

function count(wave: ZombieKind[], kind: ZombieKind): number {
  return wave.filter((k) => k === kind).length;
}

function cost(wave: ZombieKind[]): number {
  return wave.reduce((sum, k) => sum + tuning.cost[k], 0);
}

test('composeWave_any_level_spends_budget_without_overspending', () => {
  expect(waveBudget(1, 0, tuning)).toBe(12);
  expect(waveBudget(3, 2, tuning)).toBe(26);
  for (let level = 1; level <= 12; level++) {
    for (let w = 0; w < 3; w++) {
      const wave = composeWave(level, w, tuning, createRng(level * 10 + w));
      const budget = waveBudget(level, w, tuning);
      expect(cost(wave)).toBeLessThanOrEqual(budget);
      expect(cost(wave)).toBeGreaterThanOrEqual(budget - 1);
    }
  }
});

test('composeWave_composition_follows_level_unlocks', () => {
  const at = (level: number, w: number): ZombieKind[] => composeWave(level, w, tuning, createRng(1));
  // ур. 1: шаркуны, бегуны только в третьей волне
  expect(at(1, 0).every((k) => k === 'shambler')).toBe(true);
  expect(at(1, 1).every((k) => k === 'shambler')).toBe(true);
  expect(count(at(1, 2), 'runner')).toBeGreaterThan(0);
  expect(count(at(1, 2), 'runner')).toBeLessThan(at(1, 2).length / 2);
  for (let level = 1; level <= 3; level++) {
    for (let w = 0; w < 3; w++) {
      expect(count(at(level, w), 'spitter')).toBe(0);
      if (level < 3 || w < 2) expect(count(at(level, w), 'fatty')).toBe(0);
    }
  }
  expect(count(at(2, 0), 'runner')).toBeGreaterThan(0);
  expect(count(at(3, 2), 'fatty')).toBe(1);
  expect(count(at(4, 0), 'spitter')).toBeGreaterThan(0);
  expect(count(at(4, 1), 'fatty')).toBe(0);
  expect(count(at(5, 1), 'fatty')).toBe(1);
  expect(count(at(5, 2), 'fatty')).toBe(2);
});

test('composeWave_same_seed_same_order', () => {
  expect(composeWave(6, 2, tuning, createRng(42))).toEqual(composeWave(6, 2, tuning, createRng(42)));
  expect(composeWave(6, 2, tuning, createRng(42))).not.toEqual(composeWave(6, 2, tuning, createRng(43)));
});

test('levelScaling_hp_grows_speed_capped', () => {
  expect(levelHpMul(1, tuning)).toBe(1);
  expect(levelHpMul(3, tuning)).toBeCloseTo(1.16);
  expect(levelSpeedMul(1, tuning)).toBe(1);
  expect(levelSpeedMul(5, tuning)).toBeCloseTo(1.12);
  expect(levelSpeedMul(50, tuning)).toBe(1.4);
});
