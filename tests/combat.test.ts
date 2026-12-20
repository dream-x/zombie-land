import { expect, test } from 'vitest';
import { CELL, STEP } from '../src/core/config';
import { createRng } from '../src/core/rng';
import {
  createArena,
  createWorld,
  isSolidCell,
  loadTuning,
  setSolid,
  spawnPickup,
  spawnZombie,
  step,
  type Arena,
  type Input,
  type WeaponId,
  type World,
  type ZombieKind,
} from '../src/systems/world';

const KINDS: ZombieKind[] = ['shambler', 'runner', 'fatty', 'spitter'];
const WEAPONS: WeaponId[] = ['crowbar', 'shotgun', 'uzi'];

function makeArena(): Arena {
  const arena = createArena(25, 14);
  for (let y = 4; y <= 8; y++) setSolid(arena, 8, y);
  for (let x = 14; x <= 18; x++) setSolid(arena, x, 9);
  setSolid(arena, 18, 8);
  return arena;
}

function idle(): Input {
  return { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
}

function runScripted(seed: number): { state: string; world: World } {
  const world = createWorld({ seed, arena: makeArena(), tuning: loadTuning(), playerX: 200, playerY: 60 });
  const place = createRng(seed + 1);
  for (let i = 0; i < 40; i++) {
    spawnZombie(world, KINDS[i % 4], 24 + place.next() * 350, 130 + place.next() * 70);
  }
  spawnPickup(world, 'medkit', 150, 60);
  const input = idle();
  for (let i = 0; i < 600; i++) {
    input.moveX = Math.cos(i * 0.021);
    input.moveY = Math.sin(i * 0.013);
    input.aimX = 200 + Math.cos(i * 0.05) * 120;
    input.aimY = 112 + Math.sin(i * 0.05) * 80;
    input.fire = i % 50 < 40;
    input.weapon = i % 90 === 0 ? WEAPONS[(i / 90) % 3] : null;
    step(world, input, STEP);
  }
  const { time, player, zombies, bullets, spits, pickups, stats } = world;
  return { state: JSON.stringify({ time, player, zombies, bullets, spits, pickups, stats }), world };
}

test('sim_same_seed_same_inputs_identical_state', () => {
  const a = runScripted(7);
  const b = runScripted(7);
  expect(a.state).toBe(b.state);
  expect(a.world.stats.shotsFired).toBeGreaterThan(0);
  expect(a.world.stats.kills).toBeGreaterThan(0);
  expect(runScripted(8).state).not.toBe(a.state);
});

test('balance_no_weapon_is_best_in_every_column', () => {
  const { weapons, zombies } = loadTuning();
  const shambler = zombies.shambler;
  const fatty = zombies.fatty;
  // доля дробин/пуль, попадающих в круг радиуса r на дистанции d при равномерном разбросе
  const hitFrac = (spreadDeg: number, r: number, d: number): number =>
    Math.min(1, (2 * Math.atan(r / d) * 180) / Math.PI / spreadDeg);
  const dmgPerUse = (id: WeaponId, r: number, d: number): number => {
    if (id === 'crowbar') return d - r <= weapons.crowbar.range ? weapons.crowbar.damage : 0;
    const w = weapons[id];
    return d <= w.range ? w.pellets * w.damage * hitFrac(w.spreadDeg, r, d) : 0;
  };
  const CLOSE = 12;
  const row = (id: WeaponId) => {
    const cd = weapons[id].cooldown;
    const uses = (hp: number, r: number): number => Math.ceil(hp / dmgPerUse(id, r, CLOSE));
    return {
      weapon: id,
      burstClose: dmgPerUse(id, shambler.radius, CLOSE),
      dpsClose: dmgPerUse(id, shambler.radius, CLOSE) / cd,
      ttkShambler: (uses(shambler.hp, shambler.radius) - 1) * cd,
      ttkFatty: (uses(fatty.hp, fatty.radius) - 1) * cd,
      dps100: dmgPerUse(id, shambler.radius, 100) / cd,
      dps150: dmgPerUse(id, shambler.radius, 150) / cd,
      range: weapons[id].range,
      ammoPerKill: id === 'crowbar' ? 0 : uses(shambler.hp, shambler.radius) * weapons[id].ammoPerShot,
    };
  };
  const rows = WEAPONS.map(row);
  console.table(
    rows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v])),
    ),
  );
  const [crowbar, shotgun, uzi] = rows;

  // цена: монтировка бесплатна
  expect(crowbar.ammoPerKill).toBeLessThan(shotgun.ammoPerKill);
  expect(crowbar.ammoPerKill).toBeLessThan(uzi.ammoPerKill);
  // залп в упор и толстяк — шотган
  expect(shotgun.burstClose).toBeGreaterThan(crowbar.burstClose);
  expect(shotgun.burstClose).toBeGreaterThan(uzi.burstClose);
  expect(shotgun.ttkFatty).toBeLessThan(crowbar.ttkFatty);
  expect(shotgun.ttkFatty).toBeLessThan(uzi.ttkFatty);
  // дальность — узи
  expect(uzi.range).toBeGreaterThan(shotgun.range);
  expect(uzi.dps100).toBeGreaterThan(shotgun.dps100);
  expect(uzi.dps150).toBeGreaterThan(0);
  expect(shotgun.dps150).toBe(0);
  expect(crowbar.dps100).toBe(0);
});

function overlapsWall(arena: Arena, x: number, y: number, r: number): boolean {
  for (let cy = 0; cy < arena.h; cy++) {
    for (let cx = 0; cx < arena.w; cx++) {
      if (!isSolidCell(arena, cx, cy)) continue;
      const nx = Math.max(cx * CELL, Math.min(x, cx * CELL + CELL));
      const ny = Math.max(cy * CELL, Math.min(y, cy * CELL + CELL));
      if ((x - nx) ** 2 + (y - ny) ** 2 < (r - 1e-6) ** 2) return true;
    }
  }
  return false;
}

test('collision_player_pushed_into_walls_never_overlaps_solid', () => {
  const arena = makeArena();
  for (let dir = 0; dir < 16; dir++) {
    const world = createWorld({ seed: 1, arena, tuning: loadTuning(), playerX: 200, playerY: 100 });
    const input = idle();
    const a = (dir / 16) * Math.PI * 2;
    for (let i = 0; i < 400; i++) {
      // на полпути поворачиваем на 90°: заезд в угол и скольжение вдоль стены
      const b = i < 200 ? a : a + Math.PI / 2;
      input.moveX = Math.cos(b);
      input.moveY = Math.sin(b);
      step(world, input, STEP);
      const p = world.player;
      if (overlapsWall(arena, p.x, p.y, p.r)) throw new Error(`dir ${dir} step ${i}: player in wall at ${p.x},${p.y}`);
    }
    // упёрся, а не остался стоять на месте
    expect(Math.hypot(world.player.x - 200, world.player.y - 100)).toBeGreaterThan(20);
  }
});

function killsWith(weapon: WeaponId, kills: number): number {
  const world = createWorld({ seed: 5, arena: createArena(12, 12), tuning: loadTuning(), playerX: 96, playerY: 96 });
  const input: Input = { moveX: 0, moveY: 0, aimX: 196, aimY: 96, fire: true, weapon };
  let drops = 0;
  for (let k = 0; k < kills; k++) {
    spawnZombie(world, 'runner', 114, 96).hp = 1;
    world.player.hp = world.player.maxHp;
    world.player.ammo.shells = 6;
    world.player.ammo.uzi = 40;
    for (let i = 0; i < 120 && world.zombies.length > 0; i++) {
      step(world, input, STEP);
      for (const e of world.events) if (e.type === 'drop') drops++;
    }
    expect(world.zombies.length).toBe(0);
  }
  expect(world.stats.kills).toBe(kills);
  return drops;
}

test('drops_crowbar_kill_drops_ammo_firearm_kill_never', () => {
  const byCrowbar = killsWith('crowbar', 200);
  expect(byCrowbar).toBeGreaterThan(90);
  expect(byCrowbar).toBeLessThan(150);
  expect(killsWith('shotgun', 200)).toBe(0);
  expect(killsWith('uzi', 200)).toBe(0);
});

test('zombies_wall_between_walk_around_and_reach_player', () => {
  // стена во всю высоту с проёмом в 2 клетки у нижнего края: напрямую к игроку не пройти
  const arena = createArena(25, 14);
  for (let y = 1; y <= 10; y++) setSolid(arena, 12, y);
  for (const kind of ['shambler', 'fatty'] as ZombieKind[]) {
    const world = createWorld({ seed: 1, arena, tuning: loadTuning(), playerX: 4.5 * CELL, playerY: 3.5 * CELL });
    spawnZombie(world, kind, 20.5 * CELL, 3.5 * CELL);
    for (let i = 0; i < 60 * 40 && world.player.alive && world.stats.damageTaken === 0; i++) step(world, idle(), STEP);
    expect(world.stats.damageTaken).toBeGreaterThan(0);
  }
});

test('монтировка: 15 ударов в полную силу, дальше вяло, отдых возвращает силы', () => {
  const world = createWorld({ seed: 1, arena: createArena(20, 20), tuning: loadTuning(), playerX: 200, playerY: 200 });
  const w = world.tuning.weapons.crowbar;
  world.player.weapon = 'crowbar';
  const hold: Input = { moveX: 0, moveY: 0, aimX: 300, aimY: 200, fire: true, weapon: null };
  const swings: number[] = [];
  for (let i = 0; swings.length < w.stamina + 3 && i < 5000; i++) {
    step(world, hold, STEP);
    if (world.events.some((e) => e.type === 'swing')) swings.push(world.time);
  }
  const gap = (i: number): number => swings[i] - swings[i - 1];
  expect(gap(w.stamina - 1)).toBeCloseTo(w.cooldown, 1);
  expect(gap(w.stamina + 2)).toBeCloseTo(w.cooldown * w.tiredCooldown, 1);
  expect(world.player.swingTired).toBe(true);
  const rest: Input = { ...hold, fire: false };
  for (let t = 0; t < w.staminaDelay + w.stamina / w.staminaRegen + 0.2; t += STEP) step(world, rest, STEP);
  expect(world.player.stamina).toBe(w.stamina);
});
