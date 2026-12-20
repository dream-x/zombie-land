import { expect, test } from 'vitest';
import { CELL, STEP } from '../src/core/config';
import { OUTCOMES, damageCrate, rollOutcome } from '../src/systems/crates';
import {
  createArena,
  createWorld,
  isSolidAt,
  loadTuning,
  spawnCrate,
  spawnZombie,
  step,
  type Input,
  type World,
} from '../src/systems/world';

const IDLE: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };

function makeWorld(seed: number): World {
  return createWorld({ seed, arena: createArena(30, 20), tuning: loadTuning(), playerX: 200, playerY: 168 });
}

test('crate_outcomes_follow_weights_and_repeat_for_same_seed', () => {
  const roll = (seed: number): string[] => {
    const w = makeWorld(seed);
    return Array.from({ length: 4000 }, () => rollOutcome(w));
  };
  const a = roll(11);
  expect(roll(11)).toEqual(a);
  expect(roll(12)).not.toEqual(a);
  const weights = loadTuning().crates.weights;
  const total = OUTCOMES.reduce((s, o) => s + weights[o], 0);
  for (const o of OUTCOMES) {
    const share = a.filter((x) => x === o).length / a.length;
    expect(Math.abs(share - weights[o] / total)).toBeLessThan(0.03);
  }
  // приёмка M07 «за 10 вскрытий ≥4 разных исхода»: веса дают это в ~96% десяток
  let varied = 0;
  for (let i = 0; i < a.length; i += 10) if (new Set(a.slice(i, i + 10)).size >= 4) varied++;
  expect(varied / (a.length / 10)).toBeGreaterThan(0.9);
});

test('grenade_hurts_inside_blast_radius_and_spares_outside', () => {
  const w = makeWorld(3);
  const t = w.tuning.crates;
  for (const o of OUTCOMES) t.weights[o] = o === 'grenade' ? 1 : 0;
  w.tuning.zombies.shambler.speed = 0;
  // игрок в 32 px слева от ящика, шаркуны в 32 px и в 64 px справа
  const crate = spawnCrate(w, 200 + 2 * CELL, 168)!;
  expect(isSolidAt(w.arena, crate.x, crate.y)).toBe(true);
  const near = spawnZombie(w, 'shambler', crate.x + 32, crate.y);
  const far = spawnZombie(w, 'shambler', crate.x + 64, crate.y);
  const px = w.player.x;

  damageCrate(w, crate, t.hp, 0);
  expect(w.crates).toHaveLength(0);
  expect(w.grenades).toHaveLength(1);
  expect(isSolidAt(w.arena, crate.x, crate.y)).toBe(false);

  let ticks = 0;
  let booms = 0;
  for (let i = 0; i < Math.ceil(t.fuse / STEP) + 5; i++) {
    step(w, IDLE, STEP);
    for (const e of w.events) {
      if (e.type === 'grenadeTick') ticks++;
      if (e.type === 'explosion') booms++;
    }
  }
  expect(booms).toBe(1);
  expect(ticks).toBeGreaterThanOrEqual(3);
  expect(w.grenades).toHaveLength(0);
  expect(w.zombies).not.toContain(near);
  expect(far.hp).toBe(far.maxHp);
  expect(w.player.hp).toBe(w.player.maxHp - t.blastDamage * t.blastPlayerMul);
  expect(w.player.x).toBeLessThan(px - 1);
});
