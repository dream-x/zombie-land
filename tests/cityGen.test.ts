import { expect, test } from 'vitest';
import { CELL } from '../src/core/config';
import ru from '../src/data/i18n/ru.json';
import tuning from '../src/data/tuning/city.json';
import { fatFlood } from '../src/systems/arenaGen/grid';
import { generateCity, goalFor, GOALS, type CityPlan } from '../src/systems/cityGen';
import { bfs } from '../src/systems/cityGen/paths';
import { POI_KINDS } from '../src/systems/cityGen/pois';
import { rayWall } from '../src/systems/collision';

const cellOf = (p: { x: number; y: number }, w: number): number => Math.floor(p.y / CELL) * w + Math.floor(p.x / CELL);
const layout = (p: CityPlan): string =>
  p.districts.map((d) => `${d.kind}@${d.rect.cx},${d.rect.cy},${d.rect.w},${d.rect.h}`).join('|');

/** Возвращает список нарушений инвариантов плана (пусто — всё хорошо) */
function violations(p: CityPlan): string[] {
  const { w, h, solid } = p.arena;
  const bad: string[] = [];
  const S = tuning.size;
  if (w < S.wMin || w > S.wMax || h < S.hMin || h > S.hMax) bad.push('size');
  if (p.districts.length < 4 || p.districts.length > 7) bad.push('district count');
  if (new Set(p.districts.map((d) => d.kind)).size < 4) bad.push('< 4 kinds');

  const b = p.bossArena;
  const inHall = (i: number): boolean =>
    i % w >= b.cx && i % w < b.cx + b.w && Math.floor(i / w) >= b.cy && Math.floor(i / w) < b.cy + b.h;
  let pillarCells = 0;
  for (let i = 0; i < solid.length; i++) if (inHall(i) && solid[i]) pillarCells++;
  if (b.w < 22 || b.h < 16) bad.push('boss hall small');
  if (pillarCells < 2 * 4 || pillarCells > 4 * 4) bad.push('boss pillars');

  const door = p.bossDoor.cells.map((c) => c.cy * w + c.cx);
  if (door.some((i) => !solid[i])) bad.push('door open');
  const mid = door[door.length >> 1];
  const front = [mid - 1, mid + 1, mid - w, mid + w].find((n) => !solid[n] && !inHall(n));
  if (front === undefined) return [...bad, 'no street at door'];

  // ящики и автоматы — тела: проверяем проходимость толстяка с ними
  const blocked = solid.slice();
  // тела мест интереса (бочки, гнездо, клетка, запертые ворота…) — тоже тела
  const poiBodies = p.pois.flatMap((q) => q.cells.map((c) => c.cy * w + c.cx));
  // рубильники цели — тоже тела
  const switches = p.goal === 'switches' ? p.parts.map((q) => cellOf(q, w)) : [];
  const bodies = [...p.crates, ...p.barrels, ...p.deals].map((q) => cellOf(q, w)).concat(poiBodies, switches);
  for (const i of bodies) {
    if (solid[i]) bad.push('body in wall');
    blocked[i] = 1;
  }
  const start = cellOf(p.playerStart, w);
  const key = cellOf(p.key, w);
  const hallCenter = cellOf(b.center, w);
  const { cover } = fatFlood(blocked, w, h, start % w, Math.floor(start / w));
  let free = 0;
  let reached = 0;
  for (let i = 0; i < solid.length; i++)
    if (!blocked[i] && !inHall(i)) {
      free++;
      if (cover[i]) reached++;
    }
  if (reached < 0.9 * free) bad.push('reach < 90%');
  if (!cover[key]) bad.push('key unreachable');
  // части цели: в разных кварталах; ключ, половинки и дом носителя — достижимы толстяком (тела — через соседа)
  const parts = p.parts.map((q) => cellOf(q, w));
  const want = { key: 1, halves: 2, carrier: 1, switches: 3 }[p.goal];
  if (parts.length !== want) bad.push(`${p.goal}: ${parts.length} parts`);
  if (p.parts.some((q) => q.district < 0) || new Set(p.parts.map((q) => q.district)).size !== parts.length)
    bad.push(`${p.goal}: parts share a district`);
  for (const i of p.goal === 'switches' ? [] : parts) if (!cover[i]) bad.push(`${p.goal}: part unreachable`);
  if (!cover[front]) bad.push('door unreachable');
  if (cover[hallCenter]) bad.push('boss hall open without key');
  const touch = (i: number): boolean => [i - 1, i + 1, i - w, i + w].some((n) => cover[n]);
  for (const i of bodies) {
    // бочки стоят кучей: до зажатой в углу достаёт взрыв соседней
    const heap = p.pois.find((q) => q.kind === 'barrels' && q.cells.some((c) => c.cy * w + c.cx === i));
    if (!(heap ? heap.cells.some((c) => touch(c.cy * w + c.cx)) : touch(i))) bad.push('body unreachable');
  }
  for (const q of [...p.pickups, ...p.spawnZones, ...p.signs])
    if (!cover[cellOf(q, w)]) bad.push('spot in wall, hall or unreachable');
  // опасное место не бывает обязательным: с закрытой полосой мин и растяжкой сирены всё так же достижимо
  const safe = blocked.slice();
  for (const q of p.pois) {
    if (q.kind === 'mines')
      for (let y = q.rect.cy; y < q.rect.cy + q.rect.h; y++)
        for (let x = q.rect.cx; x < q.rect.cx + q.rect.w; x++) safe[y * w + x] = 1;
    if (q.kind === 'siren')
      for (let y = q.rect.cy; y < q.rect.cy + q.rect.h; y++)
        for (let x = q.rect.cx; x < q.rect.cx + q.rect.w; x++) safe[y * w + x] = 1;
  }
  const around = fatFlood(safe, w, h, start % w, Math.floor(start / w)).cover;
  if (!around[key] || !around[front]) bad.push('dangerous place is mandatory');
  const aroundTouch = (i: number): boolean => [i - 1, i + 1, i - w, i + w].some((n) => around[n]);
  for (const i of parts)
    if (!(p.goal === 'switches' ? aroundTouch(i) : around[i])) bad.push('dangerous place blocks a part');
  for (const i of door) blocked[i] = 0;
  if (!fatFlood(blocked, w, h, start % w, Math.floor(start / w)).cover[hallCenter])
    bad.push('boss hall closed with key');

  const minPath = 0.4 * (w + h);
  const dKey = bfs(solid, w, [key]);
  if (dKey[start] < minPath) bad.push(`start→key ${dKey[start]}`);
  if (dKey[front] < minPath) bad.push(`key→door ${dKey[front]}`);
  if (rayWall(p.arena, p.playerStart.x, p.playerStart.y, p.key.x, p.key.y) > 1) bad.push('key visible from start');

  const occupied = [
    start,
    key,
    ...(p.goal === 'halves' ? parts.slice(1) : []),
    ...bodies,
    ...p.pickups.map((q) => cellOf(q, w)),
    ...p.signs.map((q) => cellOf(q, w)),
  ];
  if (new Set(occupied).size !== occupied.length) bad.push('overlap');
  // комендантский час и ярмарка добавляют ящиков; ярмарка — второй автомат
  const W = tuning.weather;
  if (p.crates.length < 8 || p.crates.length > 16 + W.cratesAdd[p.weather]) bad.push('crates');
  if (p.deals.length < W.dealsMin[p.weather] || p.deals.length > 2) bad.push('deals');
  if (p.pois.length < 6 || p.pois.length > 10) bad.push(`pois ${p.pois.length}`);
  if (new Set(p.pois.map((q) => q.kind)).size < 4) bad.push('< 4 poi kinds');
  for (const q of p.pois) if (blocked[cellOf(q.approach, w)]) bad.push(`${q.kind} approach is taken`);
  if (!p.pickups.some((q) => q.kind === 'medkit')) bad.push('no medkit');
  for (const target of ['key', 'boss'])
    if (p.signs.filter((s) => s.target === target).length < 6) bad.push(`few ${target} signs`);
  if (p.spawnZones.length < 30) bad.push('few spawn zones');
  for (const m of p.markings) if (m.type === 'text' && !(m.text in ru)) bad.push(`no i18n key ${m.text}`);
  // бюджет времени держим числом попыток: попытка ≈ 2–3 мс
  if (p.kindCounts.attempts > 5) bad.push(`attempts ${p.kindCounts.attempts}`);
  return bad;
}

test('city_same_seed_and_level_gives_same_plan', () => {
  expect(generateCity(7, 3)).toEqual(generateCity(7, 3));
  expect(generateCity(7, 3).arena.solid).not.toEqual(generateCity(8, 3).arena.solid);
});

test('city_invariants_hold_for_100_seeds_and_6_levels', () => {
  const failures: string[] = [];
  // обычный прогон — 20 сидов; полный (npm run test:full) — все 100
  for (let seed = 1; seed <= (import.meta.env.VITE_FULL ? 100 : 20); seed++)
    for (let level = 1; level <= 6; level++)
      for (const v of violations(generateCity(seed, level))) failures.push(`${seed}/${level}: ${v}`);
  expect(failures.slice(0, 20)).toEqual([]);
}, 120_000);

// Каждая цель — на своих уровнях, при тех же инвариантах: 2×2 доходит до частей, части в разных кварталах.
test('city_every_goal_variant_keeps_invariants', () => {
  const failures: string[] = [];
  for (const goal of GOALS)
    for (let seed = 1; seed <= 8; seed++)
      for (let level = tuning.goals.fromLevel[goal]; level <= tuning.goals.fromLevel[goal] + 2; level++) {
        const p = generateCity(seed, level, goal);
        expect(p.goal).toBe(goal);
        for (const v of violations(p)) failures.push(`${goal} ${seed}/${level}: ${v}`);
      }
  expect(failures.slice(0, 20)).toEqual([]);
}, 120_000);

// Цель не повторяется в соседних городах, открывается со своего уровня; первый город — всегда ключ.
test('city_goal_never_repeats_in_neighbour_cities_and_respects_level', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 200; seed++) {
    expect(goalFor(seed, 1)).toBe('key');
    for (let level = 2; level <= 10; level++) {
      const g = goalFor(seed, level);
      expect(g).not.toBe(goalFor(seed, level - 1));
      expect(tuning.goals.fromLevel[g]).toBeLessThanOrEqual(level);
      expect(goalFor(seed, level)).toBe(g);
      seen.add(g);
    }
  }
  expect([...seen].sort()).toEqual([...GOALS].sort());
  expect(generateCity(5, 4).goal).toBe(goalFor(5, 4));
});

test('city_next_level_has_different_districts_and_grows', () => {
  let grew = 0;
  // с местами интереса город собирается дольше: обычный прогон — 30 сидов, полный — 100
  const seeds = import.meta.env.VITE_FULL ? 100 : 30;
  for (let seed = 1; seed <= seeds; seed++) {
    let prev = generateCity(seed, 1);
    for (let level = 2; level <= 6; level++) {
      const next = generateCity(seed, level);
      expect(layout(next)).not.toBe(layout(prev));
      prev = next;
    }
    const first = generateCity(seed, 1).arena;
    if (prev.arena.w * prev.arena.h > first.w * first.h) grew++;
  }
  expect(grew).toBe(seeds);
}, 60_000);

test('city_every_district_kind_appears', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 30; seed++) for (const d of generateCity(seed, 2).districts) seen.add(d.kind);
  expect([...seen].sort()).toEqual(['blocks', 'factory', 'market', 'park', 'ruins', 'yard']);
});

// Одиночные бочки: 2–4 на город, у стены улицы, вне кварталов и мест; с ними толстяк доходит до старта, частей цели и двери.
test('city_loose_barrels_stand_on_street_cells_and_city_stays_reachable', () => {
  const bad: string[] = [];
  const LB = tuning.looseBarrels;
  for (let seed = 1; seed <= 20; seed++) {
    const p = generateCity(seed, 1 + (seed % 6));
    const { w, h, solid } = p.arena;
    const tag = `${seed}/${p.level}`;
    if (p.barrels.length < LB.count[0] || p.barrels.length > LB.count[1])
      bad.push(`${tag}: ${p.barrels.length} barrels`);
    const blocked = solid.slice();
    const bodies = [...p.crates, ...p.deals, ...p.barrels].map((q) => cellOf(q, w));
    for (const q of p.pois) for (const c of q.cells) bodies.push(c.cy * w + c.cx);
    if (p.goal === 'switches') bodies.push(...p.parts.map((q) => cellOf(q, w)));
    for (const i of bodies) blocked[i] = 1;
    for (const b of p.barrels) {
      const i = cellOf(b, w);
      const [x, y] = [i % w, Math.floor(i / w)];
      if (solid[i]) bad.push(`${tag}: barrel in a wall`);
      if (!(solid[i - 1] || solid[i + 1] || solid[i - w] || solid[i + w])) bad.push(`${tag}: barrel off the wall`);
      const inside = (r: { cx: number; cy: number; w: number; h: number }): boolean =>
        x >= r.cx && x < r.cx + r.w && y >= r.cy && y < r.cy + r.h;
      if (p.districts.some((d) => inside(d.rect))) bad.push(`${tag}: barrel inside a district`);
      if (p.pois.some((q) => inside(q.rect))) bad.push(`${tag}: barrel inside a place`);
      if (bodies.filter((o) => o === i).length > 1) bad.push(`${tag}: barrel on another body`);
    }
    // 2×2 толстяк от старта: ключ и части цели (рубильник — через соседа), дверь, а с открытой дверью — зал
    const start = cellOf(p.playerStart, w);
    const { cover } = fatFlood(blocked, w, h, start % w, Math.floor(start / w));
    const touch = (i: number): boolean => [i - 1, i + 1, i - w, i + w].some((n) => cover[n]);
    for (const q of [p.key, ...p.parts]) {
      const i = cellOf(q, w);
      if (!(p.goal === 'switches' ? touch(i) : cover[i])) bad.push(`${tag}: goal part unreachable`);
    }
    const door = p.bossDoor.cells.map((c) => c.cy * w + c.cx);
    if (!door.some(touch)) bad.push(`${tag}: boss door unreachable`);
    for (const i of door) blocked[i] = 0;
    const hall = cellOf(p.bossArena.center, w);
    if (!fatFlood(blocked, w, h, start % w, Math.floor(start / w)).cover[hall])
      bad.push(`${tag}: boss hall unreachable`);
  }
  expect(bad).toEqual([]);
});

const poiSet = (p: CityPlan): string => [...new Set(p.pois.map((q) => q.kind))].sort().join(',');

test('city_pois_are_deterministic_and_differ_between_neighbour_cities', () => {
  expect(generateCity(11, 4).pois).toEqual(generateCity(11, 4).pois);
  for (let seed = 1; seed <= 20; seed++) {
    let prev = poiSet(generateCity(seed, 1));
    for (let level = 2; level <= 8; level++) {
      const next = poiSet(generateCity(seed, level));
      expect(next, `${seed}/${level}`).not.toBe(prev);
      prev = next;
    }
  }
}, 60_000);

test('city_every_poi_kind_appears_and_respects_its_level', () => {
  const seen = new Set<string>();
  const from: Record<string, number> = tuning.pois.fromLevel;
  for (let seed = 1; seed <= 100 && seen.size < POI_KINDS.length; seed++)
    for (let level = 1; level <= 8; level++)
      for (const q of generateCity(seed, level).pois) {
        expect(level).toBeGreaterThanOrEqual(from[q.kind]);
        seen.add(q.kind);
      }
  expect([...seen].sort()).toEqual([...POI_KINDS].sort());
}, 60_000);
