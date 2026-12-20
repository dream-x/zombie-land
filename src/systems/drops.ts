import { CELL } from '../core/config';
import { rayWall } from './collision';
import type { DamageSource, Pickup, PickupKind, World } from './types';

export function spawnPickup(world: World, kind: PickupKind, x: number, y: number): Pickup {
  const pickup: Pickup = { id: world.nextId++, kind, x, y, age: 0 };
  world.pickups.push(pickup);
  return pickup;
}

/** Запас узи с прокачкой «Длинный магазин» */
export function uziMax(world: World): number {
  return Math.round(world.tuning.weapons.uzi.maxAmmo * world.mods.uziMaxAmmo);
}

/** Патроны падают только с убитых монтировкой: того вида, которого меньше относительно максимума */
export function rollDrop(world: World, by: DamageSource, x: number, y: number): void {
  if (by !== 'crowbar') return;
  if (!world.rng.chance(world.tuning.drops.crowbarAmmoChance + world.mods.crowbarAmmoAdd)) return;
  const ammo = world.player.ammo;
  const kind: PickupKind = ammo.shells / world.tuning.weapons.shotgun.maxAmmo <= ammo.uzi / uziMax(world) ? 'shells' : 'uziAmmo';
  spawnPickup(world, kind, x, y);
  world.events.push({ type: 'drop', kind, x, y });
}

export function updatePickups(world: World, dt: number): void {
  const p = world.player;
  const ps = world.pickups;
  const radius = world.tuning.drops.pickupRadius;
  const magnet = world.mods.magnet * CELL;
  let n = 0;
  for (let i = 0; i < ps.length; i++) {
    const pk = ps[i];
    pk.age += dt;
    let dx = pk.x - p.x;
    let dy = pk.y - p.y;
    // «Магнит»: нужная находка в радиусе летит к игроку, если между ними нет стены; ненужная лежит, где лежала
    const d2 = dx * dx + dy * dy;
    if (magnet > 0 && p.alive && d2 <= magnet * magnet && d2 > 1e-6 && wanted(world, pk.kind)) {
      if (rayWall(world.arena, pk.x, pk.y, p.x, p.y) > 1) {
        const d = Math.sqrt(d2);
        const move = Math.min(d, world.tuning.drops.magnetSpeed * dt);
        pk.x -= (dx / d) * move;
        pk.y -= (dy / d) * move;
        dx = pk.x - p.x;
        dy = pk.y - p.y;
      }
    }
    if (p.alive && dx * dx + dy * dy <= radius * radius && take(world, pk.kind)) {
      world.events.push({ type: 'pickup', kind: pk.kind, x: pk.x, y: pk.y });
    } else {
      ps[n++] = pk;
    }
  }
  ps.length = n;
}

/** false — брать незачем: полное здоровье или полный запас */
function wanted(world: World, kind: PickupKind): boolean {
  const p = world.player;
  if (kind === 'medkit') return p.hp < p.maxHp;
  if (kind === 'shells') return p.ammo.shells < world.tuning.weapons.shotgun.maxAmmo;
  return p.ammo.uzi < uziMax(world);
}

/** false — брать незачем, предмет остаётся лежать */
function take(world: World, kind: PickupKind): boolean {
  if (!wanted(world, kind)) return false;
  const p = world.player;
  const d = world.tuning.drops;
  const m = world.mods;
  if (kind === 'medkit') p.hp = Math.min(p.maxHp, p.hp + d.medkitHeal * m.medkitHeal);
  else if (kind === 'shells') {
    const max = world.tuning.weapons.shotgun.maxAmmo;
    p.ammo.shells = Math.min(max, p.ammo.shells + Math.max(1, Math.round(d.shells * m.ammoPickup)));
  } else
    p.ammo.uzi = Math.min(uziMax(world), p.ammo.uzi + Math.max(1, Math.round(d.uziAmmo * m.ammoPickup * m.uziPickup)));
  return true;
}
