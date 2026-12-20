import { resolveCircle } from './collision';
import { slowAt } from './props';
import type { Input, Player, Tuning, World } from './types';
import { updateWeapons } from './weapons';

export function createPlayer(tuning: Tuning, x: number, y: number): Player {
  const t = tuning.player;
  return {
    x,
    y,
    r: t.radius,
    hp: t.hp,
    maxHp: t.hp,
    angle: 0,
    weapon: t.startWeapon,
    ammo: { shells: tuning.weapons.shotgun.startAmmo, uzi: tuning.weapons.uzi.startAmmo },
    cooldown: 0,
    invuln: 0,
    swing: 0,
    alive: true,
    cooldowns: { crowbar: 0, shotgun: 0, uzi: 0 },
    knockX: 0,
    knockY: 0,
    swingHit: false,
    stamina: tuning.weapons.crowbar.stamina,
    staminaWait: 0,
    swingTired: false,
    emptyTimer: 0,
    leech: 0,
  };
}

export function updatePlayer(world: World, input: Input, dt: number): void {
  const p = world.player;
  const t = world.tuning.player;
  p.r = t.radius;
  // сделка «Диета» режет потолок здоровья: лишнее сгорает сразу
  p.maxHp = Math.max(1, t.hp + world.mods.maxHpAdd);
  if (p.hp > p.maxHp) p.hp = p.maxHp;
  if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);
  if (!p.alive) return;
  // «Вампир»: запас лечения копится секунду и не больше
  if (world.mods.vampire > 0) p.leech = Math.min(t.leechPerSecond, p.leech + t.leechPerSecond * dt);

  let mx = input.moveX;
  let my = input.moveY;
  const len2 = mx * mx + my * my;
  if (len2 > 1) {
    const inv = 1 / Math.sqrt(len2);
    mx *= inv;
    my *= inv;
  }
  const speed = t.speed * world.mods.playerSpeed * (world.slowZones.length > 0 ? slowAt(world, p.x, p.y) : 1);
  p.x += (mx * speed + p.knockX) * dt;
  p.y += (my * speed + p.knockY) * dt;
  const decay = Math.exp((-3 * dt) / world.tuning.zombies.common.knockbackDecay);
  p.knockX *= decay;
  p.knockY *= decay;
  resolveCircle(world.arena, p, p.r);

  const ax = input.aimX - p.x;
  const ay = input.aimY - p.y;
  if (ax * ax + ay * ay > 1e-6) p.angle = Math.atan2(ay, ax);

  updateWeapons(world, input, dt);
}

/** raw — урон до сложности; x, y — откуда он пришёл (для направления вспышки и отдачи во view) */
export function hurtPlayer(world: World, raw: number, x: number, y: number): void {
  const p = world.player;
  const dmg = raw * world.difficulty.damage;
  if (!p.alive || p.invuln > 0 || dmg <= 0) return;
  p.hp = Math.max(0, p.hp - dmg);
  p.invuln = world.tuning.player.invuln;
  world.stats.damageTaken += dmg;
  world.events.push({ type: 'playerHurt', dmg, x, y, hp: p.hp });
  if (p.hp <= 0) {
    p.alive = false;
    p.swing = 0;
    world.events.push({ type: 'playerDied' });
  }
}
