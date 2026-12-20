import { CELL } from '../core/config';
import { damageBoss } from './boss';
import { rayHit, rayWall } from './collision';
import { blast, damageCrate } from './crates';
import { damageProp } from './props';
import { bulletHitsWall, sweepWall } from './projectiles';
import type { Bullet, GunId, Input, World } from './types';
import { damageZombie } from './zombies';

const DEG = Math.PI / 180;

export function updateWeapons(world: World, input: Input, dt: number): void {
  const p = world.player;
  const cds = p.cooldowns;
  // Кулдаун уходит в минус не дальше одного шага: остаток переносится на следующий выстрел,
  // иначе узи с кулдауном 0.07 с стреляла бы раз в 5 кадров вместо 4.2
  cds.crowbar = Math.max(-dt, cds.crowbar - dt);
  cds.shotgun = Math.max(-dt, cds.shotgun - dt);
  cds.uzi = Math.max(-dt, cds.uzi - dt);
  if (p.emptyTimer > 0) p.emptyTimer -= dt;
  // силы монтировки: после удара короткая пауза, потом отдых
  const cw = world.tuning.weapons.crowbar;
  if (p.staminaWait > 0) p.staminaWait -= dt;
  else p.stamina = Math.min(cw.stamina, p.stamina + cw.staminaRegen * dt);

  if (input.weapon !== null && input.weapon !== p.weapon) {
    p.weapon = input.weapon;
    p.swing = 0;
    world.events.push({ type: 'weaponSwitched', weapon: p.weapon });
  }

  if (input.fire && cds[p.weapon] <= 1e-9) {
    if (p.weapon === 'crowbar') startSwing(world);
    else fireGun(world, p.weapon);
  }
  if (p.swing > 0) advanceSwing(world, dt);
  p.cooldown = Math.max(0, cds[p.weapon]);
}

function startSwing(world: World): void {
  const p = world.player;
  const w = world.tuning.weapons.crowbar;
  // сил нет — удар всё равно будет, но медленный и слабый: монтировка не должна оставлять без защиты
  p.swingTired = p.stamina < 1;
  if (!p.swingTired && p.stamina < 2) world.events.push({ type: 'tired' });
  p.stamina = Math.max(0, p.stamina - 1);
  p.staminaWait = w.staminaDelay;
  p.cooldowns.crowbar += w.cooldown * (p.swingTired ? w.tiredCooldown : 1);
  p.swing = 1e-6;
  p.swingHit = false;
  world.events.push({ type: 'swing', x: p.x, y: p.y, angle: p.angle });
}

function advanceSwing(world: World, dt: number): void {
  const p = world.player;
  const w = world.tuning.weapons.crowbar;
  p.swing += dt / w.swingTime;
  if (!p.swingHit && p.swing >= w.hitAt) {
    p.swingHit = true;
    crowbarHit(world);
  }
  if (p.swing >= 1) p.swing = 0;
}

function crowbarHit(world: World): void {
  const p = world.player;
  const w = world.tuning.weapons.crowbar;
  const m = world.mods;
  const half = w.arcDeg * DEG * 0.5 * m.crowbarArc;
  const range = w.range * m.crowbarRange;
  const tired = p.swingTired ? w.tiredDamage : 1;
  const dmg = w.damage * m.crowbarDamage * tired;
  let landed = false;
  // ящики: та же дуга, тело — круг в полклетки
  const cr = world.tuning.crates.radius;
  for (let i = world.crates.length - 1; i >= 0; i--) {
    const c = world.crates[i];
    const dx = c.x - p.x;
    const dy = c.y - p.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > range + cr) continue;
    const dir = Math.atan2(dy, dx);
    const diff = Math.atan2(Math.sin(dir - p.angle), Math.cos(dir - p.angle));
    if (Math.abs(diff) > half + Math.atan2(cr, dist)) continue;
    // ящик — сам твёрдая клетка: удар проходит, только если первая стена на пути — он
    rayWall(world.arena, p.x, p.y, c.x, c.y);
    if (rayHit.cx !== Math.floor(c.x / CELL) || rayHit.cy !== Math.floor(c.y / CELL)) continue;
    damageCrate(world, c, dmg, dir);
  }
  // тела мест интереса: то же правило, что у ящиков
  for (let i = world.props.length - 1; i >= 0; i--) {
    const c = world.props[i];
    const dx = c.x - p.x;
    const dy = c.y - p.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > range + cr) continue;
    const dir = Math.atan2(dy, dx);
    const diff = Math.atan2(Math.sin(dir - p.angle), Math.cos(dir - p.angle));
    if (Math.abs(diff) > half + Math.atan2(cr, dist)) continue;
    rayWall(world.arena, p.x, p.y, c.x, c.y);
    if (rayHit.cx !== Math.floor(c.x / CELL) || rayHit.cy !== Math.floor(c.y / CELL)) continue;
    damageProp(world, c, dmg, dir, p.x, p.y);
  }
  const zs = world.zombies;
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i];
    if (z.state === 'dead') continue;
    const dx = z.x - p.x;
    const dy = z.y - p.y;
    const reach = range + z.r;
    const d2 = dx * dx + dy * dy;
    if (d2 > reach * reach) continue;
    const dist = Math.sqrt(d2);
    const dir = dist > 1e-6 ? Math.atan2(dy, dx) : p.angle;
    let diff = dir - p.angle;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    // дуга расширяется на угловой размер зомби: задел краем — попал
    if (Math.abs(diff) > half + Math.atan2(z.r, dist)) continue;
    if (rayWall(world.arena, p.x, p.y, z.x, z.y) <= 1) continue; // сквозь стену не бьём
    damageZombie(world, z, dmg, 'crowbar', dir, w.knockback * tired);
    landed = true;
    // шанс проверяется только с прокачкой: в «Арене» RNG не тратится
    if (z.hp <= 0 && m.crowbarBlast > 0 && world.rng.chance(m.crowbarBlast)) blasts.push(z.x, z.y);
  }
  // по индексу до исходной длины: осколки split, родившиеся от этого удара, под него не попадают
  for (let i = 0, n = world.bosses.length; i < n; i++) {
    const b = world.bosses[i];
    const dx = b.x - p.x;
    const dy = b.y - p.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > range + b.r) continue;
    const dir = dist > 1e-6 ? Math.atan2(dy, dx) : p.angle;
    const diff = Math.atan2(Math.sin(dir - p.angle), Math.cos(dir - p.angle));
    if (Math.abs(diff) > half + Math.atan2(b.r, dist)) continue;
    if (rayWall(world.arena, p.x, p.y, b.x, b.y) <= 1) continue;
    damageBoss(world, b, dmg, 'crowbar', dir);
    landed = true;
  }
  parrySpits(world, half, range + w.parryPad);
  if (landed && m.crowbarGuard > 0) p.invuln = Math.max(p.invuln, m.crowbarGuard);
  // взрывы — после удара: зомби, задетый взрывом, не получает в этом же замахе ещё и монтировкой
  for (let i = 0; i < blasts.length; i += 2) blast(world, blasts[i], blasts[i + 1], 0);
  blasts.length = 0;
}

/** x, y убитых монтировкой, которые взорвутся после удара */
const blasts: number[] = [];

/** Плевки в дуге удара сбиты: та же дуга, что по зомби, дальность с запасом; сквозь стену не достаёт */
function parrySpits(world: World, half: number, range: number): void {
  const p = world.player;
  const ss = world.spits;
  const sr = world.tuning.zombies.spitter.spitRadius;
  for (let i = ss.length - 1; i >= 0; i--) {
    const s = ss[i];
    const dx = s.x - p.x;
    const dy = s.y - p.y;
    const reach = range + sr;
    const d2 = dx * dx + dy * dy;
    if (d2 > reach * reach) continue;
    const dist = Math.sqrt(d2);
    const dir = dist > 1e-6 ? Math.atan2(dy, dx) : p.angle;
    const diff = Math.atan2(Math.sin(dir - p.angle), Math.cos(dir - p.angle));
    if (Math.abs(diff) > half + Math.atan2(sr, dist)) continue;
    if (rayWall(world.arena, p.x, p.y, s.x, s.y) <= 1) continue;
    world.events.push({ type: 'spitParried', x: s.x, y: s.y, angle: p.angle });
    ss[i] = ss[ss.length - 1];
    ss.pop();
    world.spitPool.push(s);
  }
}

function fireGun(world: World, id: GunId): void {
  const p = world.player;
  const w = world.tuning.weapons[id];
  const key = id === 'shotgun' ? 'shells' : 'uzi';
  if (p.ammo[key] < w.ammoPerShot) {
    if (p.emptyTimer <= 0) {
      p.emptyTimer = world.tuning.player.emptyClickInterval;
      world.events.push({ type: 'empty', weapon: id });
    }
    return;
  }
  p.ammo[key] -= w.ammoPerShot;
  const heavy = id === 'shotgun';
  p.cooldowns[id] += w.cooldown * (heavy ? world.mods.shotgunCooldown : 1);
  world.stats.shotsFired++;

  const mx = p.x + Math.cos(p.angle) * (p.r + w.muzzle);
  const my = p.y + Math.sin(p.angle) * (p.r + w.muzzle);
  const spread = w.spreadDeg * DEG;
  const life = w.range / w.bulletSpeed;
  const pellets = Math.max(1, Math.round(w.pellets * (heavy ? world.mods.shotgunPellets : 1)));
  // дуло упёрлось в стену или ящик: пули не рождаются, выстрел целиком уходит в препятствие
  const blocked = sweepWall(world.arena, p.x, p.y, mx, my, w.bulletRadius);
  for (let i = 0; i < pellets; i++) {
    // веер по секторам с дрожанием внутри сектора: дробь не слипается в один луч
    const a = p.angle + ((i + world.rng.next()) / pellets - 0.5) * spread;
    if (blocked <= 1) {
      bulletHitsWall(world, w.damage, p.x + (mx - p.x) * blocked, p.y + (my - p.y) * blocked, a);
      continue;
    }
    const b: Bullet = world.bulletPool.pop() ?? { x: 0, y: 0, vx: 0, vy: 0, life: 0, from: id };
    b.x = mx;
    b.y = my;
    b.vx = Math.cos(a) * w.bulletSpeed;
    b.vy = Math.sin(a) * w.bulletSpeed;
    b.life = life;
    b.from = id;
    world.bullets.push(b);
  }
  world.events.push({ type: 'shot', weapon: id, x: mx, y: my, angle: p.angle });
}
