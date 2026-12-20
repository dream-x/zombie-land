import { followDecoy } from './decoy';
import { rollDrop } from './drops';
import { fleeDir, flowDir, flowDirWide, hasLineOfSight, isWide, updateFlow } from './flow';
import { hurtPlayer } from './player';
import { addPuddle, slowAt } from './props';
import { separateZombies } from './separation';
import type { DamageSource, Spit, World, Zombie, ZombieKind, ZombieState } from './types';

export function spawnZombie(world: World, kind: ZombieKind, x: number, y: number): Zombie {
  const t = world.tuning.zombies[kind];
  // сложность: волны и походы потом ещё умножают здоровье на номер уровня
  const hp = t.hp * world.difficulty.zombieHp;
  const z: Zombie = {
    id: world.nextId++,
    kind,
    x,
    y,
    r: t.radius,
    hp,
    maxHp: hp,
    angle: Math.atan2(world.player.y - y, world.player.x - x),
    state: 'chase',
    stateTime: 0,
    knockX: 0,
    knockY: 0,
    // случайная фаза, чтобы плевуны одной волны не плевали залпом
    attackTimer: kind === 'spitter' ? world.rng.next() * world.tuning.zombies.spitter.spitInterval : 0,
  };
  world.zombies.push(z);
  return z;
}

function setState(z: Zombie, state: ZombieState): void {
  z.state = state;
  z.stateTime = 0;
}

const detour = { x: 0, y: 0 };
/** золотой угол, рад: соседние id получают далёкие фазы зигзага */
const GOLDEN = 2.39996;

export function updateZombies(world: World, dt: number): void {
  const zs = world.zombies;
  const p = world.player;
  const decay = Math.exp((-3 * dt) / world.tuning.zombies.common.knockbackDecay);
  updateFlow(world);
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i];
    if (z.state === 'dead') continue;
    const t = world.tuning.zombies[z.kind];
    z.r = t.radius;
    z.stateTime += dt;
    const dx = p.x - z.x;
    const dy = p.y - z.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const slow = world.slowZones.length > 0 ? slowAt(world, z.x, z.y) : 1;
    if (z.flee) {
      // курьер: стоит, пока игрок далеко; заметил — бежит туда, откуда до игрока дальше всего идти
      const f = z.flee;
      f.on = dist < (f.on ? f.dist * 1.6 : f.dist);
      let fx = 0;
      let fy = 0;
      if (f.on) {
        if (fleeDir(world, z.x, z.y, detour)) {
          fx = detour.x;
          fy = detour.y;
        } else if (dist > 1e-6) {
          fx = -dx / dist;
          fy = -dy / dist;
        }
        z.angle = Math.atan2(fy, fx);
      }
      let speed = f.speed;
      // не убегает — бредёт к своей точке (носитель ключа бродит по кварталу)
      if (!f.on && f.to && f.walk) {
        const wx = f.to.x - z.x;
        const wy = f.to.y - z.y;
        const wd = Math.sqrt(wx * wx + wy * wy);
        if (wd > 2) {
          fx = wx / wd;
          fy = wy / wd;
          speed = f.walk;
          z.angle = Math.atan2(fy, fx);
        }
      }
      z.x += (fx * speed * slow + z.knockX) * dt;
      z.y += (fy * speed * slow + z.knockY) * dt;
      z.knockX *= decay;
      z.knockY *= decay;
      continue;
    }
    const pace = t.speed * world.zombieSpeedMul * world.mods.zombieSpeed * slow;
    if (world.decoy && followDecoy(world, z, pace, dt)) {
      z.knockX *= decay;
      z.knockY *= decay;
      continue;
    }
    // в замахе и после удара направление заперто: телеграф показывает, куда бьют
    if (z.state === 'chase' && dist > 1e-6) z.angle = Math.atan2(dy, dx);

    // плевуну видимость нужна до решения (замах — только по открытой линии огня), остальным — только на ходу
    const spitter = z.kind === 'spitter';
    let sees = spitter && z.state === 'chase' && hasLineOfSight(world.arena, z.x, z.y, p.x, p.y, z.r);
    const drive = spitter ? thinkSpitter(world, z, dist, dt, sees) : thinkMelee(world, z, dist);
    if (drive > 0 && !spitter) sees = hasLineOfSight(world.arena, z.x, z.y, p.x, p.y, z.r);
    const speed = drive * pace;
    let ux = dist > 1e-6 ? dx / dist : 0;
    let uy = dist > 1e-6 ? dy / dist : 0;
    // игрок за стеной — идём в обход по полю расстояний, а не упираемся в стену
    if (drive > 0 && !sees && (isWide(z.r) ? flowDirWide : flowDir)(world, z.x, z.y, detour)) {
      ux = detour.x;
      uy = detour.y;
    }
    // бегун петляет поперёк пути, пока игрок на виду; в обход стен по полю — прямо, чтобы не тереться об углы.
    // Ход вперёд тот же, что без зигзага: бегун не опаздывает. Фаза — от id: петляют вразнобой.
    let side = 0;
    if (z.kind === 'runner' && sees && drive > 0) {
      const r = world.tuning.zombies.runner;
      side = r.zigzag * Math.sin(world.time * r.zigzagHz * Math.PI * 2 + z.id * GOLDEN);
      z.angle = Math.atan2(uy + ux * side, ux - uy * side);
    }
    z.x += ((ux - uy * side) * speed + z.knockX) * dt;
    z.y += ((uy + ux * side) * speed + z.knockY) * dt;
    z.knockX *= decay;
    z.knockY *= decay;
  }
  separateZombies(world);
}

/** Возвращает движение вдоль направления на игрока: 1 — к нему, -1 — от него, 0 — стоять */
function thinkMelee(world: World, z: Zombie, dist: number): number {
  const p = world.player;
  const common = world.tuning.zombies.common;
  const reach = z.r + p.r + common.attackReach;
  if (z.state === 'chase') {
    if (dist > reach) return 1;
    if (p.alive) {
      setState(z, 'windup');
      world.events.push({ type: 'zombieWindup', id: z.id, x: z.x, y: z.y });
    }
  } else if (z.state === 'windup') {
    if (z.stateTime >= common.windup) {
      if (dist <= reach + common.hitSlack) hurtPlayer(world, world.tuning.zombies[z.kind].damage, z.x, z.y);
      setState(z, 'recover');
    }
  } else if (z.stateTime >= common.recover) {
    setState(z, 'chase');
  }
  return 0;
}

function thinkSpitter(world: World, z: Zombie, dist: number, dt: number, sees: boolean): number {
  const p = world.player;
  const common = world.tuning.zombies.common;
  const t = world.tuning.zombies.spitter;
  z.attackTimer -= dt;
  if (z.state === 'chase') {
    // игрок за стеной: не плюём в стену и не держим дистанцию, а идём, пока не откроется линия огня
    if (!sees) return 1;
    // туман: плевок и дистанция короче — плевун подходит ближе
    const near = world.mods.spitRange;
    if (z.attackTimer <= 0 && p.alive && dist <= t.spitRange * near) {
      setState(z, 'windup');
      world.events.push({ type: 'zombieWindup', id: z.id, x: z.x, y: z.y });
      return 0;
    }
    return dist > t.keepFar * near ? 1 : dist < t.keepNear * near ? -1 : 0;
  }
  if (z.state === 'windup') {
    if (z.stateTime >= common.windup) {
      spit(world, z, dist);
      z.attackTimer = t.spitInterval - common.windup; // период плевков = spitInterval вместе с замахом
      setState(z, 'recover');
    }
  } else if (z.stateTime >= common.spitRecover) {
    setState(z, 'chase');
  }
  return 0;
}

function spit(world: World, z: Zombie, dist: number): void {
  const p = world.player;
  const t = world.tuning.zombies.spitter;
  const dirX = dist > 1e-6 ? (p.x - z.x) / dist : Math.cos(z.angle);
  const dirY = dist > 1e-6 ? (p.y - z.y) / dist : Math.sin(z.angle);
  const s: Spit = world.spitPool.pop() ?? { x: 0, y: 0, vx: 0, vy: 0, life: 0 };
  s.x = z.x + dirX * z.r;
  s.y = z.y + dirY * z.r;
  s.vx = dirX * t.spitSpeed;
  s.vy = dirY * t.spitSpeed;
  s.life = t.spitLife;
  world.spits.push(s);
  world.events.push({ type: 'spit', x: s.x, y: s.y });
}

/** angle — направление удара (рад): по нему летит отброс и кровь во view */
export function damageZombie(
  world: World,
  z: Zombie,
  dmg: number,
  by: DamageSource,
  angle: number,
  knockback: number,
): void {
  if (z.state === 'dead') return;
  const t = world.tuning.zombies[z.kind];
  z.hp -= dmg;
  z.knockX += Math.cos(angle) * knockback * t.knockbackMul;
  z.knockY += Math.sin(angle) * knockback * t.knockbackMul;
  world.events.push({ type: 'zombieHit', id: z.id, kind: z.kind, x: z.x, y: z.y, by, dmg, angle });
  if (z.hp > 0) return;
  z.hp = 0;
  setState(z, 'dead');
  world.stats.kills++;
  world.stats.score += t.score;
  if (by === 'crowbar') world.stats.killsByCrowbar++;
  world.events.push({ type: 'zombieDied', id: z.id, kind: z.kind, x: z.x, y: z.y, by, angle });
  rollDrop(world, by, z.x, z.y);
  if (z.kind === 'fatty') world.bursts.push(z);
  const p = world.player;
  // «Вампир»: лечение из запаса, который копится не быстрее leechPerSecond — подмога босса не лечит без меры
  if (world.mods.vampire > 0 && p.alive && p.hp < p.maxHp) {
    const heal = Math.min(world.mods.vampire, p.leech, p.maxHp - p.hp);
    p.hp += heal;
    p.leech -= heal;
  }
}

/**
 * Толстяки, умершие в этом шаге, лопаются: урон зомби в радиусе (добитый толстяк встаёт в ту же очередь — цепь),
 * немного урона игроку вплотную, лужа слизи на месте. Раз в шаг, до removeDeadZombies.
 */
export function burstFatties(world: World): void {
  const bs = world.bursts;
  if (bs.length === 0) return;
  const B = world.tuning.zombies.fatty.burst;
  const zs = world.zombies;
  for (let i = 0; i < bs.length; i++) {
    const f = bs[i];
    world.events.push({ type: 'slimeBurst', x: f.x, y: f.y, radius: B.radius });
    for (let k = 0; k < zs.length; k++) {
      const z = zs[k];
      if (z.state === 'dead') continue;
      const dx = z.x - f.x;
      const dy = z.y - f.y;
      const reach = B.radius + z.r;
      if (dx * dx + dy * dy > reach * reach) continue;
      damageZombie(world, z, B.damage, 'grenade', Math.atan2(dy, dx), B.knockback);
    }
    const p = world.player;
    const reach = B.playerRadius + p.r;
    if ((p.x - f.x) ** 2 + (p.y - f.y) ** 2 <= reach * reach) hurtPlayer(world, B.playerDamage, f.x, f.y);
    addPuddle(world, f.x, f.y, B.puddleR, B.puddleLife, B.puddleMul, B.puddleGrow);
  }
  bs.length = 0;
}

/** Убирает мёртвых, сохраняя порядок: порядок массива влияет на детерминизм расталкивания */
export function removeDeadZombies(world: World): void {
  const zs = world.zombies;
  let n = 0;
  for (let i = 0; i < zs.length; i++) {
    if (zs[i].state !== 'dead') zs[n++] = zs[i];
  }
  zs.length = n;
}
