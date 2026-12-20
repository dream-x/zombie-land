import { CELL } from '../core/config';
import { damageBoss } from './boss';
import { isSolidCell, setSolid } from './collision';
import { spawnPickup } from './drops';
import { hurtPlayer } from './player';
import { damageProp } from './props';
import type { Crate, CrateOutcome, World } from './types';
import { damageZombie, spawnZombie } from './zombies';

/** Порядок фиксирован: от него зависит, какой исход выпадет на одно и то же число RNG */
export const OUTCOMES: readonly CrateOutcome[] = ['medkit', 'shells', 'uziAmmo', 'grenade', 'clown', 'jackpot'];

const cellOf = (v: number): number => Math.floor(v / CELL);

/** Ящик занимает клетку целиком и делает её стеной, пока цел. null — клетка уже занята */
export function spawnCrate(world: World, x: number, y: number): Crate | null {
  const cx = cellOf(x);
  const cy = cellOf(y);
  if (isSolidCell(world.arena, cx, cy)) return null;
  const crate: Crate = { id: world.nextId++, x: (cx + 0.5) * CELL, y: (cy + 0.5) * CELL, hp: world.tuning.crates.hp };
  world.crates.push(crate);
  setSolid(world.arena, cx, cy);
  world.flow.cell = -1;
  return crate;
}

export function crateAt(world: World, x: number, y: number): Crate | null {
  const cx = cellOf(x);
  const cy = cellOf(y);
  for (const c of world.crates) if (cellOf(c.x) === cx && cellOf(c.y) === cy) return c;
  return null;
}

/** angle — направление удара: туда ящик дёргается и летят щепки */
export function damageCrate(world: World, crate: Crate, dmg: number, angle: number): void {
  if (crate.hp <= 0) return;
  crate.hp -= dmg;
  world.events.push({ type: 'crateHit', id: crate.id, x: crate.x, y: crate.y, angle });
  if (crate.hp <= 0) openCrate(world, crate);
}

export function rollOutcome(world: World): CrateOutcome {
  const weights = world.tuning.crates.weights;
  let total = 0;
  for (const o of OUTCOMES) total += Math.max(0, weights[o]);
  let roll = world.rng.next() * total;
  for (const o of OUTCOMES) {
    roll -= Math.max(0, weights[o]);
    if (roll < 0) return o;
  }
  return OUTCOMES[0];
}

function openCrate(world: World, crate: Crate): void {
  const t = world.tuning.crates;
  world.crates.splice(world.crates.indexOf(crate), 1);
  setSolid(world.arena, cellOf(crate.x), cellOf(crate.y), false);
  world.flow.cell = -1;
  const { x, y } = crate;
  const outcome = rollOutcome(world);
  let points = 0;
  if (outcome === 'grenade') {
    world.grenades.push({ id: world.nextId++, x, y, fuse: t.fuse });
  } else if (outcome === 'clown') {
    const n = Math.round(t.clownCount);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      spawnZombie(world, 'runner', x + Math.cos(a) * 4, y + Math.sin(a) * 4);
    }
  } else if (outcome === 'jackpot') {
    points = t.jackpotScore;
    world.stats.score += points;
  } else {
    spawnPickup(world, outcome, x, y);
  }
  world.events.push({ type: 'crateOpened', id: crate.id, outcome, x, y, points });
}

export function updateGrenades(world: World, dt: number): void {
  const gs = world.grenades;
  const tick = Math.max(0.05, world.tuning.crates.tickInterval);
  // взрыв может вскрыть соседний ящик с гранатой: она встанет в конец списка и дотикает в этом же шаге
  for (let i = 0; i < gs.length; ) {
    const g = gs[i];
    const before = Math.ceil(g.fuse / tick - 1e-6);
    g.fuse -= dt;
    if (g.fuse <= 0) {
      gs.splice(i, 1);
      blast(world, g.x, g.y, world.tuning.crates.blastPlayerMul);
      continue;
    }
    if (Math.ceil(g.fuse / tick - 1e-6) < before) world.events.push({ type: 'grenadeTick', id: g.id, x: g.x, y: g.y });
    i++;
  }
}

/**
 * Взрыв гранаты: ранит всех в радиусе — зомби, игрока и соседние ящики; стены взрыв не останавливают.
 * playerMul — доля урона игроку; 0 — игрока не задевает (взрывная монтировка).
 */
export function blast(world: World, x: number, y: number, playerMul: number): void {
  const t = world.tuning.crates;
  const r = t.blastRadius;
  world.events.push({ type: 'explosion', x, y, radius: r });

  for (const z of world.zombies) {
    if (z.state === 'dead') continue;
    const dx = z.x - x;
    const dy = z.y - y;
    const reach = r + z.r;
    if (dx * dx + dy * dy > reach * reach) continue;
    damageZombie(world, z, t.blastDamage, 'grenade', Math.atan2(dy, dx), t.blastKnockback);
  }

  for (let i = 0, n = world.bosses.length; i < n; i++) {
    const b = world.bosses[i];
    const dx = b.x - x;
    const dy = b.y - y;
    const reach = r + b.r;
    if (dx * dx + dy * dy <= reach * reach) damageBoss(world, b, t.blastDamage, 'grenade', Math.atan2(dy, dx));
  }

  const p = world.player;
  const px = p.x - x;
  const py = p.y - y;
  const pd = Math.sqrt(px * px + py * py);
  if (playerMul > 0 && p.alive && pd <= r + p.r) {
    hurtPlayer(world, t.blastDamage * playerMul, x, y);
    const a = pd > 1e-6 ? Math.atan2(py, px) : p.angle + Math.PI;
    p.knockX += Math.cos(a) * t.blastKnockback;
    p.knockY += Math.sin(a) * t.blastKnockback;
  }

  const near = world.crates.filter((c) => Math.hypot(c.x - x, c.y - y) <= r + t.radius);
  for (const c of near) damageCrate(world, c, t.blastDamage, Math.atan2(c.y - y, c.x - x));
  if (world.props.length > 0) {
    const props = world.props.filter((c) => Math.hypot(c.x - x, c.y - y) <= r + t.radius);
    for (const c of props) damageProp(world, c, t.blastDamage, Math.atan2(c.y - y, c.x - x), x, y);
  }
}
