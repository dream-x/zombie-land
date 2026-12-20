import { CELL } from '../../src/core/config';
import { isSolidAt, type Input, type World } from '../../src/systems/world';

/** Простой бот для тестов-прогонов: целится в ближайшего зомби, стреляет, отходит, когда тесно. */
export function botInput(world: World, tick: number): Input {
  const p = world.player;
  let best: { x: number; y: number } | null = null;
  let bestD = Infinity;
  for (const z of world.zombies) {
    const d = Math.hypot(z.x - p.x, z.y - p.y);
    if (d < bestD) {
      bestD = d;
      best = z;
    }
  }
  const weapon = p.ammo.shells > 0 && bestD < 70 ? 'shotgun' : p.ammo.uzi > 0 ? 'uzi' : 'crowbar';
  if (!best) return { moveX: 0, moveY: 0, aimX: p.x + 1, aimY: p.y, fire: false, weapon };
  // с монтировкой идём на зомби, со стволом — пятимся; лёгкий снос вбок, чтобы не упираться в стену
  const sign = weapon === 'crowbar' ? 1 : bestD < 60 ? -1 : 0;
  const side = Math.sin(tick / 45) * 0.6;
  const dx = (best.x - p.x) / (bestD || 1);
  const dy = (best.y - p.y) / (bestD || 1);
  return { moveX: sign * dx - side * dy, moveY: sign * dy + side * dx, aimX: best.x, aimY: best.y, fire: true, weapon };
}

/** Игрок не умирает: прогон проверяет устойчивость симуляции, а не баланс. */
export function keepAlive(world: World): void {
  world.player.hp = world.player.maxHp;
}

/** Нарушения, которые не должны случаться ни на одном шаге: NaN, выход за карту, тело внутри стены. */
export function worldProblems(world: World): string[] {
  const out: string[] = [];
  const { arena } = world;
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x <= arena.w * CELL && y <= arena.h * CELL;
  const check = (name: string, o: { x: number; y: number }): void => {
    if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) out.push(`${name}: NaN position`);
    else if (!inside(o.x, o.y)) out.push(`${name}: outside the map at ${o.x.toFixed(1)},${o.y.toFixed(1)}`);
    else if (isSolidAt(arena, o.x, o.y))
      out.push(`${name}: centre inside a wall at ${o.x.toFixed(1)},${o.y.toFixed(1)}`);
  };
  check('player', world.player);
  for (const z of world.zombies) check(`zombie ${z.kind}#${z.id}`, z);
  if (!Number.isFinite(world.player.hp)) out.push('player: NaN hp');
  if (!Number.isFinite(world.stats.score)) out.push('stats: NaN score');
  return out;
}

/** Компактный отпечаток состояния мира для проверки детерминизма. */
export function worldDigest(world: World): string {
  const r = (v: number): number => Math.round(v * 100) / 100;
  const p = world.player;
  return JSON.stringify({
    t: r(world.time),
    p: [r(p.x), r(p.y), r(p.hp), p.ammo.shells, p.ammo.uzi],
    z: world.zombies.map((z) => [z.kind, r(z.x), r(z.y), r(z.hp)]),
    s: world.stats,
  });
}
