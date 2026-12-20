import { expect, test } from 'vitest';
import { readParams } from '../src/core/params';
import { STEP } from '../src/core/config';
import { hasLineOfSight } from '../src/systems/flow';
import {
  createArena,
  createWorld,
  loadTuning,
  setSolid,
  spawnCrate,
  spawnZombie,
  step,
  type Arena,
  type Input,
  type World,
} from '../src/systems/world';

// Регрессии внешнего ревью: каждая воспроизводилась на коде до починки

function idle(): Input {
  return { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
}

function makeWorld(arena: Arena, playerX: number, playerY: number): World {
  return createWorld({ seed: 5, arena, tuning: loadTuning(), playerX, playerY });
}

function aimAt(world: World, input: Input, deg: number): void {
  const a = (deg * Math.PI) / 180;
  input.aimX = world.player.x + Math.cos(a) * 100;
  input.aimY = world.player.y + Math.sin(a) * 100;
}

test('flow_fatty_takes_wide_gap_instead_of_jamming_in_one_cell_gap', () => {
  // стена поперёк арены: щель в 1 клетку прямо на коротком пути и проход в 2 клетки далеко справа
  const arena = createArena(25, 14);
  for (let x = 1; x <= 23; x++) if (x !== 12 && x !== 21 && x !== 22) setSolid(arena, x, 7);
  const world = makeWorld(arena, 200, 40);
  const fatty = spawnZombie(world, 'fatty', 200, 180);
  const input = idle();
  for (let i = 0; i < 40 * 60 && world.stats.damageTaken === 0; i++) step(world, input, STEP);
  expect(world.stats.damageTaken).toBeGreaterThan(0);
  expect(fatty.y).toBeLessThan(7 * 16);
});

test('flow_fatty_still_reaches_player_through_wide_corridor_with_corners', () => {
  // змейка из проходов в 2 клетки: поле для крупных тел не должно застревать на поворотах
  const arena = createArena(25, 14);
  for (let x = 1; x <= 21; x++) setSolid(arena, x, 4);
  for (let x = 3; x <= 23; x++) setSolid(arena, x, 8);
  const world = makeWorld(arena, 40, 40);
  spawnZombie(world, 'fatty', 40, 190);
  const input = idle();
  for (let i = 0; i < 70 * 60 && world.stats.damageTaken === 0; i++) step(world, input, STEP);
  expect(world.stats.damageTaken).toBeGreaterThan(0);
});

test('bullet_muzzle_inside_wall_does_not_spawn_and_hit_behind_corner', () => {
  const arena = createArena(25, 16);
  setSolid(arena, 10, 10);
  const world = makeWorld(arena, 155, 172);
  const z = spawnZombie(world, 'fatty', 186, 190);
  const input = idle();
  input.fire = true;
  for (let i = 0; i < 20; i++) {
    input.weapon = i === 0 ? 'uzi' : null;
    aimAt(world, input, 30);
    step(world, input, STEP);
  }
  expect(world.stats.shotsFired).toBeGreaterThan(0);
  expect(z.hp).toBe(z.maxHp);
});

test('bullet_stops_at_wall_corner_crossed_between_steps', () => {
  const arena = createArena(25, 16);
  setSolid(arena, 10, 10);
  const world = makeWorld(arena, 129.36, 160.345);
  world.tuning.weapons.uzi.spreadDeg = 0;
  // луч срезает нижний левый угол клетки (10,10) хордой короче шага пули
  const dx = 22;
  const dy = 10;
  const len = Math.hypot(dx, dy);
  const z = spawnZombie(world, 'fatty', world.player.x + (dx / len) * 74, world.player.y + (dy / len) * 74);
  const input = idle();
  input.fire = true;
  let wallHits = 0;
  for (let i = 0; i < 30; i++) {
    input.weapon = i === 0 ? 'uzi' : null;
    input.aimX = world.player.x + dx;
    input.aimY = world.player.y + dy;
    step(world, input, STEP);
    wallHits += world.events.filter((e) => e.type === 'bulletWall').length;
  }
  expect(wallHits).toBeGreaterThan(0);
  expect(z.hp).toBe(z.maxHp);
});

test('bullet_breaks_crate_the_player_is_pressed_against', () => {
  const arena = createArena(25, 16);
  const world = makeWorld(arena, 155, 168);
  const crate = spawnCrate(world, 168, 168)!;
  const hp = crate.hp;
  const input = idle();
  input.fire = true;
  for (let i = 0; i < 3; i++) {
    input.weapon = i === 0 ? 'uzi' : null;
    aimAt(world, input, 0);
    step(world, input, STEP);
  }
  expect(crate.hp).toBeLessThan(hp);
});

test('crowbar_does_not_hit_zombie_or_crate_through_wall', () => {
  const arena = createArena(25, 16);
  setSolid(arena, 10, 10);
  const world = makeWorld(arena, 155, 168);
  const z = spawnZombie(world, 'shambler', 181, 168);
  const crate = spawnCrate(world, 184, 168)!;
  const crateHp = crate.hp;
  const input = idle();
  input.fire = true;
  for (let i = 0; i < 10; i++) {
    aimAt(world, input, 0);
    step(world, input, STEP);
  }
  expect(z.hp).toBe(z.maxHp);
  expect(crate.hp).toBe(crateHp);
});

test('crowbar_still_hits_zombie_and_crate_in_the_open', () => {
  const world = makeWorld(createArena(25, 16), 155, 168);
  const z = spawnZombie(world, 'shambler', 175, 160);
  const crate = spawnCrate(world, 168, 184)!;
  const crateHp = crate.hp;
  const input = idle();
  input.fire = true;
  for (let i = 0; i < 10; i++) {
    aimAt(world, input, 20);
    step(world, input, STEP);
  }
  expect(z.hp).toBeLessThan(z.maxHp);
  expect(crate.hp).toBeLessThan(crateHp);
});

test('spitter_without_line_of_fire_walks_around_instead_of_spitting_into_wall', () => {
  const arena = createArena(25, 16);
  for (let y = 5; y <= 13; y++) setSolid(arena, 10, y);
  const world = makeWorld(arena, 120, 152);
  const z = spawnZombie(world, 'spitter', 216, 152);
  const input = idle();
  let blindSpits = 0;
  for (let i = 0; i < 60 * 60; i++) {
    step(world, input, STEP);
    for (const e of world.events)
      if (e.type === 'zombieWindup' && !hasLineOfSight(arena, z.x, z.y, world.player.x, world.player.y, 0))
        blindSpits++;
  }
  expect(blindSpits).toBe(0);
  expect(Math.hypot(z.x - 216, z.y - 152)).toBeGreaterThan(16);
  expect(world.stats.damageTaken).toBeGreaterThan(0);
});

test('start level is bounded before a scene builds its world', () => {
  const level = (value: string) => readParams('?level=' + value, 'ru').level;
  for (const raw of ['Infinity', '1e999', 'NaN', '0', '-1', '1.2', '101', '9007199254740991'])
    expect(level(raw), raw).toBe(1);
  expect(level('19')).toBe(19);
  expect(level('100')).toBe(100);
});
