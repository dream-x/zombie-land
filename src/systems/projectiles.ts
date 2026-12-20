import { CELL } from '../core/config';
import { bossSeg, damageBoss, firstBossOnSegment } from './boss';
import { isSolidAt, rayHit, rayWall } from './collision';
import { crateAt, damageCrate } from './crates';
import { hurtPlayer } from './player';
import { damageProp, propAt } from './props';
import type { Arena, World, Zombie } from './types';
import { damageZombie } from './zombies';

/** Клетка, в которую упёрся последний sweepWall */
const wallCell = { cx: 0, cy: 0 };

/**
 * Круг радиуса r летит по отрезку: доля пути до первой стены, 2 — путь свободен.
 * Три луча (центр и края): клетка 16 px между лучами пули не помещается.
 */
export function sweepWall(arena: Arena, x0: number, y0: number, x1: number, y1: number, r: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.sqrt(dx * dx + dy * dy);
  let best = rayWall(arena, x0, y0, x1, y1);
  wallCell.cx = rayHit.cx;
  wallCell.cy = rayHit.cy;
  if (len < 1e-6 || r <= 0) return best;
  const nx = (-dy / len) * r;
  const ny = (dx / len) * r;
  for (let side = -1; side <= 1; side += 2) {
    const t = rayWall(arena, x0 + nx * side, y0 + ny * side, x1 + nx * side, y1 + ny * side);
    if (t < best) {
      best = t;
      wallCell.cx = rayHit.cx;
      wallCell.cy = rayHit.cy;
    }
  }
  return best;
}

/** Пуля упёрлась в клетку из последнего sweepWall: ящик в ней получает урон, стена — искры */
export function bulletHitsWall(world: World, dmg: number, x: number, y: number, angle: number): void {
  const crate = crateAt(world, (wallCell.cx + 0.5) * CELL, (wallCell.cy + 0.5) * CELL);
  if (crate) damageCrate(world, crate, dmg, angle);
  else if (world.props.length > 0) {
    const prop = propAt(world, wallCell.cx, wallCell.cy);
    if (prop) damageProp(world, prop, dmg, angle, world.player.x, world.player.y);
  }
  world.events.push({ type: 'bulletWall', x, y });
}

export function updateBullets(world: World, dt: number): void {
  const bs = world.bullets;
  for (let i = bs.length - 1; i >= 0; i--) {
    const b = bs[i];
    const w = world.tuning.weapons[b.from];
    const nx = b.x + b.vx * dt;
    const ny = b.y + b.vy * dt;
    // срабатывает первый контакт по пути: стена (или ящик) либо зомби
    const wallT = sweepWall(world.arena, b.x, b.y, nx, ny, w.bulletRadius);
    const hit = firstZombieOnSegment(world, b.x, b.y, nx, ny, w.bulletRadius);
    const boss = world.bosses.length > 0 ? firstBossOnSegment(world, b.x, b.y, nx, ny, w.bulletRadius) : null;
    let dead = true;
    if (boss && bossSeg.t <= wallT && (!hit || bossSeg.t <= zombieT)) {
      damageBoss(world, boss, w.damage, b.from, Math.atan2(b.vy, b.vx));
    } else if (hit && zombieT <= wallT) {
      damageZombie(world, hit, w.damage, b.from, Math.atan2(b.vy, b.vx), w.knockback);
    } else if (wallT <= 1) {
      bulletHitsWall(world, w.damage, b.x + (nx - b.x) * wallT, b.y + (ny - b.y) * wallT, Math.atan2(b.vy, b.vx));
    } else {
      b.x = nx;
      b.y = ny;
      b.life -= dt;
      dead = b.life <= 0;
    }
    if (dead) {
      bs[i] = bs[bs.length - 1];
      bs.pop();
      world.bulletPool.push(b);
    }
  }
}

/** Доля пути, на которой пуля коснулась зомби из последнего firstZombieOnSegment */
let zombieT = 2;

/** Заметание отрезком: пуля проходит 8 px за шаг и проскочила бы бегуна точечной проверкой */
function firstZombieOnSegment(
  world: World,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): Zombie | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  const zs = world.zombies;
  let best: Zombie | null = null;
  let bestT = 2;
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i];
    if (z.state === 'dead') continue;
    const fx = z.x - x0;
    const fy = z.y - y0;
    const along = len2 > 0 ? (fx * dx + fy * dy) / len2 : 0;
    const t = along < 0 ? 0 : along > 1 ? 1 : along;
    const cx = fx - dx * t;
    const cy = fy - dy * t;
    const rr = z.r + radius;
    if (cx * cx + cy * cy > rr * rr) continue;
    // момент входа в круг, а не ближайшая к центру точка: иначе зомби у стены проигрывал бы стене
    const perp2 = fx * fx + fy * fy - along * along * len2;
    const enter = len2 > 0 ? Math.max(0, along - Math.sqrt(Math.max(0, rr * rr - perp2) / len2)) : 0;
    if (enter < bestT) {
      best = z;
      bestT = enter;
    }
  }
  zombieT = bestT;
  return best;
}

export function updateSpits(world: World, dt: number): void {
  const ss = world.spits;
  const p = world.player;
  const t = world.tuning.zombies.spitter;
  for (let i = ss.length - 1; i >= 0; i--) {
    const s = ss[i];
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.life -= dt;
    let dead = s.life <= 0 || isSolidAt(world.arena, s.x, s.y);
    if (!dead && p.alive) {
      const dx = s.x - p.x;
      const dy = s.y - p.y;
      const rr = p.r + t.spitRadius;
      if (dx * dx + dy * dy <= rr * rr) {
        hurtPlayer(world, t.spitDamage, s.x, s.y);
        dead = true;
      }
    }
    if (dead) {
      ss[i] = ss[ss.length - 1];
      ss.pop();
      world.spitPool.push(s);
    }
  }
}
