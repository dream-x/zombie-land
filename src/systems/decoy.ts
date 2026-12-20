import T from '../data/tuning/decoy.json';
import { rayWall } from './collision';
import { hasLineOfSight } from './flow';
import type { World, Zombie } from './types';

/** Громкая посылка. Будильник приманивает зомби, в конце срабатывает пружина. */
export interface Decoy {
  x: number;
  y: number;
  left: number;
  /** Сколько убийств должно быть в этом городе для следующего заряда. */
  readyAt: number;
}

export function createDecoy(): Decoy {
  return { x: 0, y: 0, left: 0, readyAt: 0 };
}

export function stepDecoy(world: World, drop: boolean, dt: number): void {
  const box = world.decoy;
  const p = world.player;
  if (!box || !p.alive) return;
  if (box.left <= 0) {
    if (!drop || world.stats.kills < box.readyAt) return;
    box.x = p.x;
    box.y = p.y;
    box.left = T.seconds;
    box.readyAt = world.stats.kills + T.rechargeKills;
    world.events.push({ type: 'decoyDrop' });
    return;
  }
  const beat = Math.ceil((box.left - 1e-6) / T.beat);
  box.left = Math.max(0, box.left - dt);
  if (box.left > 1e-6) {
    if (Math.ceil((box.left - 1e-6) / T.beat) !== beat) world.events.push({ type: 'decoyTick' });
    return;
  }
  box.left = 0;
  world.events.push({ type: 'decoyPop', x: box.x, y: box.y });
  // Без урона и награды. Стены гасят толчок, носитель ключа не меняет маршрут.
  for (const z of world.zombies) {
    if (z.state === 'dead' || z.flee) continue;
    const dx = z.x - box.x;
    const dy = z.y - box.y;
    const d = Math.hypot(dx, dy);
    if (d > T.pulseRadius || rayWall(world.arena, box.x, box.y, z.x, z.y) <= 1) continue;
    const kick = T.pulseKnock * world.tuning.zombies[z.kind].knockbackMul;
    z.knockX += (d ? dx / d : Math.cos(z.angle)) * kick;
    z.knockY += (d ? dy / d : Math.sin(z.angle)) * kick;
    z.state = 'recover';
    z.stateTime = 0;
  }
}

/** Уводим только преследователей с прямым путём. Начатый удар по курьеру не отменяется. */
export function followDecoy(world: World, z: Zombie, speed: number, dt: number): boolean {
  const box = world.decoy;
  if (!box || box.left <= 0 || z.kind === 'spitter' || z.state !== 'chase' || z.flee) return false;
  const dx = box.x - z.x;
  const dy = box.y - z.y;
  const d2 = dx * dx + dy * dy;
  if (d2 > T.range ** 2 || !hasLineOfSight(world.arena, z.x, z.y, box.x, box.y, z.r)) return false;
  const d = Math.sqrt(d2);
  const move = d > 0 ? Math.min(speed * dt, Math.max(0, d - z.r - T.radius)) / d : 0;
  z.angle = Math.atan2(dy, dx);
  z.x += dx * move + z.knockX * dt;
  z.y += dy * move + z.knockY * dt;
  return true;
}
