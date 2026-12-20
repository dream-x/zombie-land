import { expect, test } from 'vitest';
import { STEP } from '../src/core/config';
import T from '../src/data/tuning/decoy.json';
import { createDecoy, followDecoy, stepDecoy } from '../src/systems/decoy';
import { createArena, createWorld, loadTuning, setSolid, spawnZombie, step } from '../src/systems/world';

function start() {
  const w = createWorld({ arena: createArena(30, 20), tuning: loadTuning(), seed: 2, playerX: 120, playerY: 120 });
  w.decoy = createDecoy();
  stepDecoy(w, true, STEP);
  w.player.x = 280;
  return w;
}

test('the decoy diverts a pursuer in sight, then pushes it away without damage', () => {
  const w = start();
  const z = spawnZombie(w, 'shambler', 165, 120);
  const input = { moveX: 0, moveY: 0, aimX: 300, aimY: 120, fire: false, weapon: null };
  step(w, input, STEP);
  expect(z.x).toBeLessThan(165);
  for (let i = 1; i < Math.round(T.seconds / STEP); i++) step(w, input, STEP);
  expect(w.events.some((e) => e.type === 'decoyPop')).toBe(true);
  expect(z.knockX).toBeGreaterThan(0);
  expect(z.hp).toBe(z.maxHp);
  expect(w.player.hp).toBe(w.player.maxHp);
  expect(w.decoy?.left).toBe(0);
  stepDecoy(w, true, STEP);
  expect(w.decoy?.left).toBe(0);
  w.stats.kills = T.rechargeKills;
  stepDecoy(w, true, STEP);
  expect(w.decoy).toMatchObject({ left: T.seconds, x: 280, readyAt: 2 * T.rechargeKills });
});

test('walls, spitters and committed attacks cannot be bypassed with a decoy', () => {
  const w = start();
  const z = spawnZombie(w, 'runner', 165, 120);
  z.state = 'windup';
  expect(followDecoy(w, z, 90, STEP)).toBe(false);
  z.state = 'chase';
  const spitter = spawnZombie(w, 'spitter', 200, 120);
  expect(followDecoy(w, spitter, 40, STEP)).toBe(false);
  setSolid(w.arena, 9, 7);
  expect(followDecoy(w, z, 90, STEP)).toBe(false);
  stepDecoy(w, false, T.seconds);
  expect(z.knockX).toBe(0);
});
