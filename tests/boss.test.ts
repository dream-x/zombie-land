import { expect, test } from 'vitest';
import { CELL, STEP } from '../src/core/config';
import { damageBoss, inBossZone, spawnBoss } from '../src/systems/boss';
import { BOSS_MODS, BOSS_WEAPONS, CHASSIS, generateBoss, weaponCount, type BossSpec } from '../src/systems/bossGen';
import { isSolidAt } from '../src/systems/collision';
import {
  createArena,
  createWorld,
  loadTuning,
  setSolid,
  step,
  type Arena,
  type Input,
  type SimEvent,
  type World,
} from '../src/systems/world';

/** Зал как в тире ?gym=boss: 26×18 клеток, четыре колонны 2×2 */
function hall(): Arena {
  const arena = createArena(26, 18);
  for (const [x, y] of [[7, 5], [17, 5], [7, 11], [17, 11]])
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) setSolid(arena, x + i, y + j);
  return arena;
}

function arenaWorld(seed: number): World {
  const world = createWorld({ seed, arena: hall(), tuning: loadTuning(), playerX: 5 * CELL, playerY: 9 * CELL });
  world.player.ammo.shells = world.tuning.weapons.shotgun.maxAmmo;
  world.player.ammo.uzi = world.tuning.weapons.uzi.maxAmmo;
  return world;
}

const idle = (): Input => ({ moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null });

/** Опасно ли стоять в точке: зона телеграфа, мина или стена */
function unsafe(world: World, x: number, y: number): boolean {
  if (isSolidAt(world.arena, x, y)) return true;
  for (const b of world.bosses) if (b.zone && inBossZone(b.zone, x, y, 8)) return true;
  for (const m of world.bossMines) if (Math.hypot(m.x - x, m.y - y) < m.r + 8) return true;
  return false;
}

/** Простой бот: кружит вокруг босса на дистанции выстрела, выходит из красных зон и стреляет, пока есть чем */
function botInput(world: World, input: Input): void {
  const p = world.player;
  let target = world.bosses[0];
  for (const b of world.bosses) if (Math.hypot(b.x - p.x, b.y - p.y) < Math.hypot(target.x - p.x, target.y - p.y)) target = b;
  input.fire = false;
  input.weapon = null;
  input.moveX = input.moveY = 0;
  if (!target) return;
  const dx = target.x - p.x;
  const dy = target.y - p.y;
  const dist = Math.hypot(dx, dy) || 1;
  input.aimX = target.x;
  input.aimY = target.y;
  input.fire = true;
  const want = p.ammo.shells > 0 && (dist < 95 || p.ammo.uzi === 0) ? 'shotgun' : p.ammo.uzi > 0 ? 'uzi' : 'crowbar';
  if (want !== p.weapon) input.weapon = want;
  // желаемое направление: по касательной вокруг босса с поправкой к радиусу 85
  const radial = Math.max(-1, Math.min(1, (dist - 85) / 30));
  const wx = -dy / dist + (dx / dist) * radial;
  const wy = dx / dist + (dy / dist) * radial;
  let best = -Infinity;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    let score = (ux * wx + uy * wy) * 0.6;
    if (!unsafe(world, p.x + ux * 14, p.y + uy * 14)) score += 2;
    if (!unsafe(world, p.x + ux * 30, p.y + uy * 30)) score += 1;
    if (score > best) {
      best = score;
      input.moveX = ux;
      input.moveY = uy;
    }
  }
}

interface Fight {
  killed: boolean;
  seconds: number;
  events: Set<SimEvent['type']>;
  state: string;
}

function fight(spec: BossSpec, seconds: number): Fight {
  const world = arenaWorld(spec.seed);
  spawnBoss(world, spec, 20 * CELL, 9 * CELL);
  const input = idle();
  const events = new Set<SimEvent['type']>();
  let killed = false;
  let t = 0;
  for (; t < seconds && !killed && world.player.alive; t += STEP) {
    botInput(world, input);
    step(world, input, STEP);
    for (const e of world.events) {
      events.add(e.type);
      if (e.type === 'bossDied' && e.final) killed = true;
    }
  }
  const { player, bosses, bossShots, bossMines, zombies, stats } = world;
  return { killed, seconds: t, events, state: JSON.stringify({ player, bosses, bossShots, bossMines, zombies, stats }) };
}

test('bossGen_same_seed_same_spec_and_seeds_cover_every_part', () => {
  const chassis = new Set<string>();
  const weapons = new Set<string>();
  const mods = new Set<string>();
  for (let seed = 1; seed <= 200; seed++) {
    const a = generateBoss(seed, 7);
    expect(generateBoss(seed, 7)).toEqual(a);
    chassis.add(a.chassis);
    a.weapons.forEach((w) => weapons.add(w));
    mods.add(String(a.mod));
  }
  expect(chassis.size).toBe(CHASSIS.length);
  expect(weapons.size).toBe(BOSS_WEAPONS.length);
  expect(mods.size).toBe(BOSS_MODS.length);
});

test('bossGen_200_seeds_levels_1_to_10_valid_and_stronger_each_level_no_repeat_of_prev', () => {
  for (let seed = 1; seed <= 200; seed++) {
    let prevHp = 0;
    let prev: BossSpec | undefined;
    for (let level = 1; level <= 10; level++) {
      const s = generateBoss(seed, level);
      expect(CHASSIS).toContain(s.chassis);
      expect(s.weapons.length).toBe(weaponCount(level));
      expect(s.weapons.length).toBe(level >= 6 ? 3 : level >= 3 ? 2 : 1);
      expect(new Set(s.weapons).size).toBe(s.weapons.length);
      for (const w of s.weapons) expect(BOSS_WEAPONS).toContain(w);
      if (level === 1) expect(s.mod).toBeNull();
      else expect(BOSS_MODS).toContain(s.mod);
      expect(s.hp).toBeGreaterThan(prevHp);
      expect(s.speed).toBeGreaterThan(0);
      expect(s.radius).toBeLessThan(CELL); // иначе не работает обход стен для широких тел
      expect(s.contactDamage).toBeGreaterThan(0);
      prevHp = s.hp;

      // цепочка городов: следующий босс не повторяет шасси и основной набор оружия прошлого
      const next = generateBoss(seed * 31 + level, level, prev);
      if (prev) {
        expect(next.chassis).not.toBe(prev.chassis);
        expect(next.weapons[0]).not.toBe(prev.weapons[0]);
        expect([...next.weapons].sort()).not.toEqual([...prev.weapons].sort());
      }
      prev = next;
    }
  }
});

test('boss_fight_bot_kills_level_1_within_90s_but_not_level_8', () => {
  // эти сиды дают все четыре шасси и все шесть видов оружия
  const seen = new Set<string>();
  for (const seed of [1, 2, 4, 7, 9, 12, 21, 24]) {
    const easy = generateBoss(seed, 1);
    seen.add(easy.chassis);
    const a = fight(easy, 90);
    expect(a.killed, `seed ${seed} ${easy.chassis} ${easy.weapons.join('+')}`).toBe(true);
    expect(a.events.has('bossTelegraph')).toBe(true);
    expect(a.events.has('bossPhase')).toBe(true);
    expect(fight(easy, 90).state).toBe(a.state); // детерминизм боя
    const hard = generateBoss(seed, 8);
    expect(fight(hard, 90).killed, `seed ${seed} level 8 ${hard.chassis}`).toBe(false);
  }
  expect(seen.size).toBe(4);
}, 60000);

test('boss_armored_takes_less_from_the_front_full_from_behind', () => {
  const world = arenaWorld(3);
  const spec: BossSpec = { ...generateBoss(3, 2), mod: 'armored' };
  const b = spawnBoss(world, spec, 20 * CELL, 9 * CELL);
  b.angle = Math.PI; // смотрит влево, на игрока
  damageBoss(world, b, 100, 'uzi', 0); // пуля летит вправо — в лоб
  expect(b.maxHp - b.hp).toBeCloseTo(100 * world.tuning.boss.mods.armorMul);
  const before = b.hp;
  damageBoss(world, b, 100, 'uzi', Math.PI); // пуля летит влево — в спину
  expect(before - b.hp).toBeCloseTo(100);
  const hits = world.events.filter((e) => e.type === 'bossHit');
  expect(hits.map((e) => e.blocked)).toEqual([true, false]);
});

test('boss_split_spawns_2_to_3_minis_and_only_the_last_death_is_final', () => {
  const world = arenaWorld(4);
  const spec: BossSpec = { ...generateBoss(4, 3), mod: 'split' };
  const b = spawnBoss(world, spec, 20 * CELL, 9 * CELL);
  damageBoss(world, b, spec.hp * 2, 'grenade', 0);
  const died = world.events.filter((e) => e.type === 'bossDied');
  expect(died.length).toBe(1);
  expect(died[0].final).toBe(false);
  const minis = world.bosses.filter((m) => m.mini && m.state !== 'dead');
  expect(minis.length).toBeGreaterThanOrEqual(2);
  expect(minis.length).toBeLessThanOrEqual(3);
  for (const m of minis) {
    expect(m.spec.chassis).toBe(spec.chassis);
    expect(m.spec.weapons).toEqual([spec.weapons[0]]);
    expect(m.hp).toBeLessThan(spec.hp);
    expect(isSolidAt(world.arena, m.x, m.y)).toBe(false);
  }
  step(world, idle(), STEP);
  expect(world.bosses.length).toBe(minis.length); // мёртвый убран, осколки живут
  world.events.length = 0;
  minis.forEach((m) => damageBoss(world, m, m.hp * 2, 'grenade', 0));
  const finals = world.events.filter((e) => e.type === 'bossDied').map((e) => e.final);
  expect(finals).toEqual([...minis.map(() => false).slice(1), true]);
});
