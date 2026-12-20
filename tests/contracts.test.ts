import { expect, test } from 'vitest';
import { CELL } from '../src/core/config';
import { damageCrate } from '../src/systems/crates';
import { updateFlow } from '../src/systems/flow';
import { salvageRoute } from '../src/systems/salvage';
import { createArena, createWorld, loadTuning, setSolid, spawnCrate } from '../src/systems/world';
import { acceptContract, contractOffers, trackContract } from '../src/systems/contracts';
import { closeShift, createCityRun, deliverCargo, loadCityRunTuning, startSearch } from '../src/systems/cityRun';
import { generateCity } from '../src/systems/cityGen';
import { loadWavesTuning } from '../src/systems/waves';
import type { SimEvent } from '../src/systems/types';

const shot: SimEvent = { type: 'shot', weapon: 'uzi', x: 0, y: 0, angle: 0 };

test('offers are deterministic and the streak premium is capped', () => {
  const plan = generateCity(14, 1);
  const pair = contractOffers(14, plan, 0);
  expect(pair[0].kind).not.toBe(pair[1].kind);
  expect(contractOffers(14, plan, 0)).toEqual(pair);
  expect(contractOffers(14, plan, 20)).toEqual(pair.map((o) => ({ ...o, percent: o.percent + 15 })));
  for (const o of pair) expect(Number.isFinite(o.target)).toBe(true);
});

test('the last street shot counts, the first shot in the hall does not', () => {
  const offer = { kind: 'silent', target: 0, percent: 45 } as const;
  const early = acceptContract(offer);
  trackContract(early, [shot], 1, 100, true);
  expect(early.status).toBe('failed');
  const late = acceptContract(offer);
  trackContract(late, [], 1, 100, true);
  trackContract(late, [shot], 2, 100, false);
  expect(late.status).toBe('met');
});

test('express uses simulation seconds and accepts the exact deadline', () => {
  const offer = { kind: 'express', target: 60, percent: 35 } as const;
  const exact = acceptContract(offer);
  trackContract(exact, [], 60 + 1e-10, 100, true);
  expect(exact.status).toBe('met');
  const late = acceptContract(offer);
  trackContract(late, [], 60 + 1 / 60, 100, true);
  expect(late.status).toBe('failed');
});

test('the bonus is added once after cargo condition and a failed order preserves base pay', () => {
  const run = createCityRun(3, loadCityRunTuning(), loadWavesTuning());
  const offer = { kind: 'glass', target: 92, percent: 30 } as const;
  startSearch(run, offer);
  run.stake = 1000;
  run.cargo = 0.92;
  expect(deliverCargo(run).pay).toBe(1495);
  expect(run.contract?.bonus).toBe(345);
  expect(run.chain).toBe(1);
  run.phase = 'briefing';
  startSearch(run, offer);
  run.stake = 1000;
  run.cargo = 0.91;
  expect(deliverCargo(run).pay).toBe(1138);
  expect(run.chain).toBe(0);
  expect(run.completedContracts).toBe(1);
});

test('a courier can finish exactly once, only between deliveries', () => {
  const run = createCityRun(3, loadCityRunTuning(), loadWavesTuning());
  expect(closeShift(run)).toBe(false);
  startSearch(run);
  expect(closeShift(run)).toBe(false);
  run.stake = 400;
  const receipt = deliverCargo(run);
  expect(closeShift(run)).toBe(true);
  expect(closeShift(run)).toBe(false);
  expect(run).toMatchObject({ phase: 'closed', score: receipt.pay, cleared: 1 });
});

test('the pink trail skips an isolated crate and updates without player movement', () => {
  const arena = createArena(15, 13);
  const w = createWorld({ seed: 1, arena, tuning: loadTuning(), playerX: 4.5 * CELL, playerY: 3.5 * CELL });
  for (let y = 1; y < arena.h - 1; y++) setSolid(arena, 5, y);
  spawnCrate(w, 6 * CELL, 3 * CELL);
  const reachable = spawnCrate(w, 4 * CELL, 10 * CELL)!;
  setSolid(arena, 4, 6);
  updateFlow(w);
  const route = salvageRoute(w);
  expect(route[0]).toBe(w.flow.cell);
  expect(route.at(-1)).toBe(10 * arena.w + 4);
  expect(route.slice(0, -1).every((c) => arena.solid[c] === 0)).toBe(true);
  const revision = w.flow.revision;
  damageCrate(w, reachable, reachable.hp, 0);
  updateFlow(w);
  expect(w.flow.revision).toBeGreaterThan(revision);
  expect(salvageRoute(w)).toEqual([]);
});
