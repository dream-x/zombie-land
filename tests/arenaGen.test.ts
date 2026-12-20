import { expect, test } from 'vitest';
import { CELL } from '../src/core/config';
import ru from '../src/data/i18n/ru.json';
import tuning from '../src/data/tuning/arena.json';
import { fatFlood, generateLevel, type Archetype, type LevelPlan } from '../src/systems/arenaGen';
import { EVAL_BUDGET, evolveLayout } from '../src/systems/arenaGen/evolve';

const cellOf = (p: { x: number; y: number }, w: number): number => Math.floor(p.y / CELL) * w + Math.floor(p.x / CELL);

/** Возвращает список нарушений инвариантов плана (пусто — всё хорошо) */
function violations(p: LevelPlan): string[] {
  const { w, h, solid } = p.arena;
  const bad: string[] = [];
  const S = tuning.size;
  if (w < S.wMin || w > S.wMax || h < S.hMin || h > S.hMax) bad.push('size');

  let free = 0;
  for (let i = 0; i < solid.length; i++) if (!solid[i]) free++;
  if (free < 0.55 * w * h) bad.push('free area');

  // рамка цела везде, кроме двух клеток выхода
  const gap = new Set(p.exit.cells.map((c) => c.cy * w + c.cx));
  if (gap.size !== 2) bad.push('exit gap');
  for (let i = 0; i < solid.length; i++) {
    const x = i % w;
    const y = Math.floor(i / w);
    const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
    if (border && (solid[i] === 1) === gap.has(i)) bad.push('border');
  }

  const start = cellOf(p.playerStart, w);
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) if (solid[start + dy * w + dx]) bad.push('start 3x3');
  if (Math.hypot(p.playerStart.x - p.exit.x, p.playerStart.y - p.exit.y) < 0.6 * Math.max(w, h) * CELL)
    bad.push('exit too close');

  // ящики и автомат — тела: проверяем проходимость толстяка с ними
  const blocked = solid.slice();
  const bodies = [...p.crates, ...(p.deal ? [p.deal] : [])].map((b) => cellOf(b, w));
  for (const b of bodies) {
    if (solid[b]) bad.push('body in wall');
    blocked[b] = 1;
  }
  const sx = Math.floor(p.playerStart.x / CELL);
  const sy = Math.floor(p.playerStart.y / CELL);
  const { cover, count } = fatFlood(blocked, w, h, sx, sy);
  if (count < 0.9 * (free - bodies.length)) bad.push('reach < 90%');
  for (const i of gap) if (!cover[i]) bad.push('exit unreachable');
  for (const b of bodies) if (![b - 1, b + 1, b - w, b + w].some((n) => cover[n])) bad.push('body unreachable');
  for (const q of [...p.pickups, ...p.spawnZones]) if (!cover[cellOf(q, w)]) bad.push('spot in wall or unreachable');

  const occupied = [start, ...bodies, ...p.pickups.map((q) => cellOf(q, w))];
  if (new Set(occupied).size !== occupied.length) bad.push('overlap');

  const medkits = p.pickups.filter((q) => q.kind === 'medkit').length;
  if (medkits < 1 || medkits > 2) bad.push('medkits');
  if ((p.level === 1) !== p.pickups.some((q) => q.kind !== 'medkit')) bad.push('start ammo');
  if (p.crates.length < 1 || p.crates.length > 3) bad.push('crates');
  if (p.spawnZones.length < 6 || p.spawnZones.length > 12) bad.push('spawn zones');
  if (p.deal && p.level < 3) bad.push('deal too early');
  if (p.deal && ![-1, 1, -w, w].some((d) => solid[cellOf(p.deal!, w) + d])) bad.push('deal not at wall');

  const texts = p.markings.filter((m) => m.type === 'text');
  if (texts.length < 1 || texts.length > 2) bad.push('texts');
  for (const m of texts) if (!(m.text in ru)) bad.push(`no i18n key ${m.text}`);
  if (p.markings.filter((m) => m.type === 'hazard').length !== 1) bad.push('hazard');
  if (p.archetype === 'open') bad.push('fallback room');
  return bad;
}

test('arena_same_seed_gives_same_plan', () => {
  expect(generateLevel(7, 3, 'ring')).toEqual(generateLevel(7, 3, 'ring'));
  expect(generateLevel(7, 3, 'ring').arena.solid).not.toEqual(generateLevel(8, 3, 'ring').arena.solid);
});

test('arena_invariants_hold_for_300_seeds_and_8_levels', () => {
  const failures: string[] = [];
  // обычный прогон — 25 сидов; полный (npm run test:full) — все 300
  for (let seed = 1; seed <= (import.meta.env.VITE_FULL ? 300 : 25); seed++) {
    let prev: Archetype | undefined;
    for (let level = 1; level <= 8; level++) {
      const plan = generateLevel(seed, level, prev);
      if (plan.archetype === prev) failures.push(`${seed}/${level}: archetype repeated`);
      for (const v of violations(plan)) failures.push(`${seed}/${level} ${plan.twist}: ${v}`);
      prev = plan.archetype;
    }
  }
  expect(failures.slice(0, 20)).toEqual([]);
}, 180_000);

test('arena_every_archetype_and_the_deal_appear', () => {
  const seen = new Set<string>();
  let deals = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const second = generateLevel(seed, 2);
    seen.add(second.archetype);
    if (generateLevel(seed, 3).deal) deals++;
    expect(generateLevel(seed, 1).deal).toBeNull();
    expect(second.deal).toBeNull();
  }
  expect([...seen].sort()).toEqual(['cross', 'lanes', 'pillars', 'ring', 'rooms']);
  expect(deals).toBeGreaterThan(80);
  expect(deals).toBeLessThan(160);
}, 60_000);

test('evolution_same_seed_gives_same_population_result', () => {
  const a = evolveLayout(11, 5, 'cross')!;
  const b = evolveLayout(11, 5, 'cross')!;
  expect(a).toEqual(b);
  expect(a.ranked[0].genome.solid).not.toEqual(evolveLayout(12, 5, 'cross')!.ranked[0].genome.solid);
});

test('evolution_never_loses_fitness_and_stays_in_eval_budget', () => {
  // бюджет времени держим числом оценок: ~0.05 мс на оценку → 400 оценок ≈ 20 мс на уровень
  expect(EVAL_BUDGET).toBeLessThanOrEqual(400);
  let improved = 0;
  let hybrids = 0;
  for (let seed = 1; seed <= 40; seed++)
    for (let level = 1; level <= 8; level++) {
      const evo = evolveLayout(seed, level)!;
      for (let g = 1; g < evo.history.length; g++) expect(evo.history[g]).toBeGreaterThanOrEqual(evo.history[g - 1]);
      const best = evo.ranked[0];
      expect(best.genome.parent).toBe(evo.focus);
      expect(best.fitness).toBeGreaterThanOrEqual(evo.initial.fitness);
      expect(best.metrics.traps).toBe(0);
      expect(evo.evaluations).toBeLessThanOrEqual(EVAL_BUDGET);
      if (best.fitness > evo.initial.fitness) improved++;
      if (best.genome.mate) hybrids++;
    }
  expect(improved).toBeGreaterThan(240);
  expect(hybrids).toBeGreaterThan(40);
});

test('evolution_marks_hybrids_in_twist_and_keeps_archetype', () => {
  let hybrids = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const plan = generateLevel(seed, 4, 'rooms');
    expect(plan.archetype).not.toBe('rooms');
    expect(plan.twist.startsWith(`${plan.archetype}:`)).toBe(true);
    if (plan.twist.includes('×')) hybrids++;
  }
  expect(hybrids).toBeGreaterThan(5);
});
