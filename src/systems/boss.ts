import type { BossSpec, BossWeapon } from './bossGen';
import { isSolidAt, rayWall, resolveCircle } from './collision';
import { spawnPickup } from './drops';
import { flowDir, flowDirWide, hasLineOfSight, isWide, updateFlow } from './flow';
import { hurtPlayer } from './player';
import type { Boss, BossAttack, BossShot, BossZone, DamageSource, World } from './types';
import { spawnZombie } from './zombies';

const DEG = Math.PI / 180;
/** осколки split бьют слабее целого босса */
const MINI_DAMAGE = 0.6;
const dir = { x: 0, y: 0 };

const angleDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export function spawnBoss(world: World, spec: BossSpec, x: number, y: number, mini = false): Boss {
  const hp = Math.max(1, Math.round(spec.hp * world.difficulty.zombieHp));
  const b: Boss = {
    id: world.nextId++,
    spec,
    mini,
    x,
    y,
    r: spec.radius,
    angle: Math.atan2(world.player.y - y, world.player.x - x),
    hp,
    maxHp: hp,
    state: 'intro',
    stateTime: 0,
    attack: null,
    zone: null,
    phase: 0,
    enraged: false,
    attackTimer: world.tuning.boss.common.firstAttack,
    attackIndex: 0,
    sinceHurt: 0,
    roll: 0,
    orbitDir: world.rng.chance(0.5) ? 1 : -1,
    orbitTimer: world.tuning.boss.chassis.crawler.orbitFlip,
    volleysLeft: 0,
    volleyTimer: 0,
    travelled: 0,
  };
  world.bosses.push(b);
  world.events.push({ type: 'bossSpawn', id: b.id, x, y, chassis: spec.chassis, mini });
  return b;
}

/** Точка (x, y) с запасом pad попадает в зону удара */
export function inBossZone(zone: BossZone, x: number, y: number, pad = 0): boolean {
  if (zone.type === 'circles') {
    const rr = (zone.r + pad) * (zone.r + pad);
    for (const c of zone.points) if ((x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= rr) return true;
    return false;
  }
  const dx = x - zone.x;
  const dy = y - zone.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (zone.type === 'ring') return d >= zone.inner - pad && d <= zone.outer + pad;
  if (zone.type === 'cone') {
    if (d > zone.range + pad) return false;
    return d < 1e-6 || Math.abs(angleDiff(Math.atan2(dy, dx), zone.angle)) <= zone.half + Math.atan2(pad, d);
  }
  const cos = Math.cos(zone.angle);
  const sin = Math.sin(zone.angle);
  const along = dx * cos + dy * sin;
  const side = -dx * sin + dy * cos;
  return along >= -pad && along <= zone.length + pad && Math.abs(side) <= zone.width / 2 + pad;
}

const setState = (b: Boss, state: Boss['state']): void => {
  b.state = state;
  b.stateTime = 0;
};

const damageMul = (world: World, b: Boss): number =>
  (1 + world.tuning.boss.scale.damagePerLevel * (b.spec.level - 1)) * (b.mini ? MINI_DAMAGE : 1);

/** Пауза между атаками: короче с уровнем города, с каждой фазой и в ярости */
function attackInterval(world: World, b: Boss): number {
  const T = world.tuning.boss;
  const byLevel = Math.max(T.scale.cooldownMin, 1 - T.scale.cooldownPerLevel * (b.spec.level - 1));
  return (
    T.common.attackInterval *
    byLevel *
    Math.pow(T.common.phaseCooldownMul, b.phase) *
    (b.enraged ? T.mods.enrageCooldown : 1)
  );
}

function turn(b: Boss, target: number, maxRad: number): void {
  const d = angleDiff(target, b.angle);
  b.angle += d > maxRad ? maxRad : d < -maxRad ? -maxRad : d;
}

/** Сдвигает босса и возвращает true, если стена съела больше половины шага */
function advance(world: World, b: Boss, ux: number, uy: number, speed: number, dt: number): boolean {
  const want = speed * dt;
  if (want < 1e-6) return false;
  const ox = b.x;
  const oy = b.y;
  b.x += ux * want;
  b.y += uy * want;
  resolveCircle(world.arena, b, b.r);
  return (b.x - ox) * ux + (b.y - oy) * uy < want * 0.5;
}

/** Пишет в dir единичный вектор к игроку, а если он за стеной — в обход. true — игрок на прямой видимости */
function steer(world: World, b: Boss): boolean {
  const p = world.player;
  const dx = p.x - b.x;
  const dy = p.y - b.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  dir.x = d > 1e-6 ? dx / d : 1;
  dir.y = d > 1e-6 ? dy / d : 0;
  const sees = hasLineOfSight(world.arena, b.x, b.y, p.x, p.y, b.r);
  if (!sees) (isWide(b.r) ? flowDirWide : flowDir)(world, b.x, b.y, dir);
  return sees;
}

function move(world: World, b: Boss, dt: number): boolean {
  const T = world.tuning.boss;
  const p = world.player;
  const speed = b.spec.speed * (b.enraged ? T.mods.enrageSpeed : 1) * world.zombieSpeedMul * world.mods.zombieSpeed;
  const dist = Math.hypot(p.x - b.x, p.y - b.y);
  const sees = steer(world, b);
  const toX = dir.x;
  const toY = dir.y;
  switch (b.spec.chassis) {
    case 'brute': {
      const c = T.chassis.brute;
      advance(world, b, toX, toY, speed, dt);
      turn(b, Math.atan2(toY, toX), c.turnDeg * DEG * dt);
      break;
    }
    case 'crawler': {
      const c = T.chassis.crawler;
      let ux = toX;
      let uy = toY;
      if (sees) {
        // кружит: вдоль касательной, а радиальная поправка держит орбиту
        const radial = Math.max(-1, Math.min(1, (dist - c.orbitRadius) / 30));
        ux = -toY * b.orbitDir + toX * radial;
        uy = toX * b.orbitDir + toY * radial;
        const len = Math.sqrt(ux * ux + uy * uy) || 1;
        ux /= len;
        uy /= len;
      }
      b.orbitTimer -= dt;
      const blocked = advance(world, b, ux, uy, speed, dt);
      if (blocked || b.orbitTimer <= 0) {
        b.orbitDir = -b.orbitDir;
        b.orbitTimer = c.orbitFlip * (0.6 + 0.8 * world.rng.next());
      }
      turn(b, Math.atan2(uy, ux), c.turnDeg * DEG * dt);
      break;
    }
    case 'truck': {
      const c = T.chassis.truck;
      // руль поворачивается медленно, а скорость набирается: мимо игрока грузовик проносится по дуге
      const diff = angleDiff(Math.atan2(toY, toX), b.angle);
      turn(b, b.angle + diff, c.turnDeg * DEG * dt);
      const target = speed * (Math.abs(diff) > 1 ? 0.45 : 1);
      b.roll += Math.max(-c.accel * 2 * dt, Math.min(c.accel * dt, target - b.roll));
      if (advance(world, b, Math.cos(b.angle), Math.sin(b.angle), b.roll, dt)) b.roll *= c.wallBounce;
      break;
    }
    case 'cyborg': {
      const c = T.chassis.cyborg;
      let ux = toX;
      let uy = toY;
      let k = 1;
      if (sees && dist <= c.keepFar) {
        // в своей полосе дистанций ходит боком, слишком близко — пятится по диагонали
        const back = dist < c.keepNear ? -0.8 : 0;
        ux = -toY * b.orbitDir + toX * back;
        uy = toX * b.orbitDir + toY * back;
        const len = Math.sqrt(ux * ux + uy * uy) || 1;
        ux /= len;
        uy /= len;
        k = back < 0 ? 1 : 0.6;
      }
      if (advance(world, b, ux, uy, speed * k, dt)) b.orbitDir = -b.orbitDir;
      turn(b, Math.atan2(sees ? p.y - b.y : toY, sees ? p.x - b.x : toX), c.turnDeg * DEG * dt);
      break;
    }
  }
  return sees;
}

/** Киборг чередует оружие с очередью из винтовки; у остальных — только оружие из спецификации */
function nextAttack(b: Boss): BossAttack {
  const ws = b.spec.weapons;
  const i = b.attackIndex++;
  if (b.spec.chassis !== 'cyborg') return ws[i % ws.length];
  return i % 2 === 0 ? 'rifle' : ws[((i - 1) / 2) % ws.length];
}

const AIMED: readonly BossAttack[] = ['charge', 'barrage', 'flame', 'rifle'];

/** Длина луча от босса до первой стены, не дальше max */
function reach(world: World, b: Boss, angle: number, max: number): number {
  const t = rayWall(world.arena, b.x, b.y, b.x + Math.cos(angle) * max, b.y + Math.sin(angle) * max);
  return t <= 1 ? t * max : max;
}

const perLevel = (base: number, per: number, b: Boss): number =>
  Math.max(1, Math.round((base + per * (b.spec.level - 1)) * (b.mini ? 0.5 : 1)));

function startTelegraph(world: World, b: Boss, kind: BossAttack): void {
  const W = world.tuning.boss.weapons;
  const p = world.player;
  const aim = Math.atan2(p.y - b.y, p.x - b.x);
  let zone: BossZone;
  switch (kind) {
    case 'charge':
      zone = { type: 'line', x: b.x, y: b.y, angle: aim, length: reach(world, b, aim, W.charge.range), width: b.r * 2 };
      break;
    case 'rifle':
      zone = {
        type: 'line',
        x: b.x,
        y: b.y,
        angle: aim,
        length: reach(world, b, aim, W.rifle.speed * W.rifle.life),
        width: 3,
      };
      break;
    case 'barrage':
      zone = {
        type: 'cone',
        x: b.x,
        y: b.y,
        angle: aim,
        half: W.barrage.spreadDeg * DEG * 0.5,
        range: Math.min(160, W.barrage.speed * W.barrage.life),
      };
      break;
    case 'flame':
      zone = { type: 'cone', x: b.x, y: b.y, angle: aim, half: W.flame.halfDeg * DEG, range: W.flame.range };
      break;
    case 'shockwave':
      zone = { type: 'ring', x: b.x, y: b.y, inner: b.r + W.shockwave.safeGap, outer: W.shockwave.outer };
      break;
    case 'summon': {
      const n = perLevel(W.summon.count, W.summon.countPerLevel, b);
      const start = world.rng.next() * Math.PI * 2;
      const points: { x: number; y: number }[] = [];
      for (let i = 0; i < n; i++) {
        const a = start + (i / n) * Math.PI * 2;
        const x = b.x + Math.cos(a) * W.summon.ring;
        const y = b.y + Math.sin(a) * W.summon.ring;
        if (!isSolidAt(world.arena, x, y)) points.push({ x, y });
      }
      zone = { type: 'circles', points, r: 7 };
      break;
    }
    case 'mines': {
      const n = perLevel(W.mines.count, W.mines.countPerLevel, b);
      // первая мина — под ноги игроку, остальные вразброс вокруг него
      const points = [{ x: p.x, y: p.y }];
      for (let i = 1; i < n; i++) {
        const a = world.rng.next() * Math.PI * 2;
        const d = (0.35 + 0.65 * world.rng.next()) * W.mines.scatter;
        const x = p.x + Math.cos(a) * d;
        const y = p.y + Math.sin(a) * d;
        if (!isSolidAt(world.arena, x, y)) points.push({ x, y });
      }
      zone = { type: 'circles', points, r: W.mines.radius };
      break;
    }
  }
  if (AIMED.includes(kind)) b.angle = aim;
  b.attack = kind;
  b.zone = zone;
  b.roll = 0;
  setState(b, 'telegraph');
  world.events.push({ type: 'bossTelegraph', id: b.id, kind, zone, duration: telegraphTime(world, kind) });
}

/** Телеграф не короче 0.5 с, как бы ни выкрутили настройку */
const telegraphTime = (world: World, kind: BossAttack): number => Math.max(0.5, world.tuning.boss.weapons[kind].telegraph);

/** Пока телеграф не заперт, прицельная зона ведёт игрока: уйти можно только в последние lockTime секунд */
function trackTelegraph(world: World, b: Boss, dt: number): void {
  const zone = b.zone;
  const C = world.tuning.boss.common;
  if (!zone || !b.attack || !AIMED.includes(b.attack) || zone.type === 'ring' || zone.type === 'circles') return;
  if (b.stateTime > telegraphTime(world, b.attack) - C.lockTime) return;
  const p = world.player;
  turn(b, Math.atan2(p.y - b.y, p.x - b.x), C.trackDeg * DEG * dt);
  zone.angle = b.angle;
  if (zone.type === 'line') {
    const W = world.tuning.boss.weapons;
    zone.length = reach(world, b, b.angle, b.attack === 'charge' ? W.charge.range : W.rifle.speed * W.rifle.life);
  }
}

function fire(world: World, b: Boss, angle: number, kind: BossShot['kind']): void {
  const w = kind === 'rifle' ? world.tuning.boss.weapons.rifle : world.tuning.boss.weapons.barrage;
  const s: BossShot = world.bossShotPool.pop() ?? { x: 0, y: 0, vx: 0, vy: 0, life: 0, dmg: 0, r: 0, kind };
  s.x = b.x + Math.cos(angle) * b.r;
  s.y = b.y + Math.sin(angle) * b.r;
  s.vx = Math.cos(angle) * w.speed;
  s.vy = Math.sin(angle) * w.speed;
  s.life = w.life;
  s.dmg = w.damage * damageMul(world, b);
  s.r = w.radius;
  s.kind = kind;
  world.bossShots.push(s);
}

function beginAttack(world: World, b: Boss): void {
  const W = world.tuning.boss.weapons;
  const p = world.player;
  const kind = b.attack!;
  setState(b, 'attack');
  world.events.push({ type: 'bossAttack', id: b.id, kind, x: b.x, y: b.y, angle: b.angle });
  switch (kind) {
    case 'charge':
      b.travelled = 0;
      break;
    case 'barrage':
      b.volleysLeft = Math.max(1, Math.round(W.barrage.volleys));
      b.volleyTimer = 0;
      break;
    case 'rifle':
      b.volleysLeft = Math.max(1, Math.round(W.rifle.shots));
      b.volleyTimer = 0;
      break;
    case 'shockwave':
      // колонна между боссом и игроком гасит волну
      if (
        p.alive &&
        b.zone &&
        inBossZone(b.zone, p.x, p.y, p.r) &&
        rayWall(world.arena, b.x, b.y, p.x, p.y) > 1
      ) {
        hurtPlayer(world, W.shockwave.damage * damageMul(world, b), b.x, b.y);
        const a = Math.atan2(p.y - b.y, p.x - b.x);
        p.knockX += Math.cos(a) * W.shockwave.knockback;
        p.knockY += Math.sin(a) * W.shockwave.knockback;
      }
      break;
    case 'summon':
      if (b.zone?.type === 'circles')
        for (const c of b.zone.points)
          spawnZombie(world, world.rng.chance(W.summon.runnerShare) ? 'runner' : 'shambler', c.x, c.y);
      break;
    case 'mines':
      if (b.zone?.type === 'circles')
        for (const c of b.zone.points)
          world.bossMines.push({
            id: world.nextId++,
            x: c.x,
            y: c.y,
            fuse: W.mines.fuse,
            r: W.mines.radius,
            dmg: W.mines.damage * damageMul(world, b),
          });
      break;
    case 'flame':
      break;
  }
}

function recover(b: Boss): void {
  b.zone = null;
  setState(b, 'recover');
}

function updateAttack(world: World, b: Boss, dt: number): void {
  const W = world.tuning.boss.weapons;
  const p = world.player;
  switch (b.attack) {
    case 'charge': {
      const cos = Math.cos(b.angle);
      const sin = Math.sin(b.angle);
      const blocked = advance(world, b, cos, sin, W.charge.speed, dt);
      b.travelled += W.charge.speed * dt;
      const min = b.r + p.r + 2;
      if (p.alive && (p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y) <= min * min) {
        const before = p.hp;
        hurtPlayer(world, W.charge.damage * damageMul(world, b), b.x, b.y);
        if (p.hp < before) {
          // сбитого отбрасывает вбок от линии рывка
          const side = (p.x - b.x) * -sin + (p.y - b.y) * cos >= 0 ? 1 : -1;
          p.knockX += (cos * 0.5 - sin * side) * W.charge.knockback;
          p.knockY += (sin * 0.5 + cos * side) * W.charge.knockback;
        }
      }
      if (blocked) {
        b.zone = null;
        setState(b, 'stunned');
        world.events.push({ type: 'bossStunned', id: b.id, x: b.x, y: b.y });
      } else if (b.travelled >= W.charge.range) recover(b);
      break;
    }
    case 'barrage':
    case 'rifle': {
      const rifle = b.attack === 'rifle';
      b.volleyTimer -= dt;
      while (b.volleysLeft > 0 && b.volleyTimer <= 0) {
        if (rifle) fire(world, b, b.angle, 'rifle');
        else {
          const n = perLevel(W.barrage.count, W.barrage.countPerLevel, b);
          // второй залп сдвинут на полшага веера: в щели первого стоять нельзя
          const shift = b.volleysLeft % 2 === 0 ? 0.5 : 0;
          for (let i = 0; i < n; i++)
            fire(world, b, b.angle + ((i + shift + 0.25) / n - 0.5) * W.barrage.spreadDeg * DEG, 'spit');
        }
        world.events.push({ type: 'bossShot', kind: rifle ? 'rifle' : 'spit', x: b.x, y: b.y });
        b.volleysLeft--;
        b.volleyTimer += rifle ? W.rifle.gap : W.barrage.volleyGap;
      }
      if (b.volleysLeft <= 0) recover(b);
      break;
    }
    case 'flame': {
      const zone = b.zone;
      if (zone?.type === 'cone') {
        turn(b, Math.atan2(p.y - b.y, p.x - b.x), W.flame.turnDeg * DEG * dt);
        zone.angle = b.angle;
        if (p.alive && inBossZone(zone, p.x, p.y, p.r) && rayWall(world.arena, b.x, b.y, p.x, p.y) > 1)
          hurtPlayer(world, W.flame.damage * damageMul(world, b), b.x, b.y);
      }
      if (b.stateTime >= W.flame.duration) recover(b);
      break;
    }
    case 'shockwave':
      if (b.stateTime >= W.shockwave.ringTime) recover(b);
      break;
    default:
      recover(b);
  }
}

function think(world: World, b: Boss, dt: number): void {
  const T = world.tuning.boss;
  switch (b.state) {
    case 'intro':
      if (b.stateTime >= T.common.introTime) setState(b, 'move');
      break;
    case 'move': {
      const sees = move(world, b, dt);
      b.attackTimer -= dt;
      if (b.attackTimer > 0 || !world.player.alive) break;
      const kind = nextAttack(b);
      // прицельные атаки ждут прямой видимости, призыв — места в толпе
      if (
        (AIMED.includes(kind) && !sees) ||
        (kind === 'summon' && world.zombies.length >= T.weapons.summon.maxAlive)
      ) {
        // единственное оружие ждёт своего случая, при выборе — очередь идёт дальше
        if (b.spec.weapons.length === 1 && b.spec.chassis !== 'cyborg') b.attackIndex--;
        b.attackTimer = 0.4;
        break;
      }
      startTelegraph(world, b, kind);
      break;
    }
    case 'telegraph':
      trackTelegraph(world, b, dt);
      if (b.stateTime >= telegraphTime(world, b.attack!)) beginAttack(world, b);
      break;
    case 'attack':
      updateAttack(world, b, dt);
      break;
    case 'recover':
      if (b.stateTime >= T.common.recover) {
        b.attack = null;
        b.attackTimer = attackInterval(world, b);
        setState(b, 'move');
      }
      break;
    case 'stunned':
      if (b.stateTime >= T.weapons.charge.stun) {
        b.attack = null;
        b.attackTimer = attackInterval(world, b) * 0.5;
        setState(b, 'move');
      }
      break;
    case 'roar':
      if (b.stateTime >= T.common.roarTime) {
        b.attackTimer = 0.3;
        setState(b, 'move');
      }
      break;
    case 'dead':
      break;
  }
}

const TOUCHY: readonly Boss['state'][] = ['move', 'telegraph', 'attack', 'recover'];

/** Босс — танк: игрока и зомби выталкивает целиком, касание ранит */
function collide(world: World, b: Boss): void {
  const p = world.player;
  const dx = p.x - b.x;
  const dy = p.y - b.y;
  const min = b.r + p.r;
  const d2 = dx * dx + dy * dy;
  if (p.alive && d2 < min * min) {
    const d = Math.sqrt(d2);
    const nx = d > 1e-6 ? dx / d : 1;
    const ny = d > 1e-6 ? dy / d : 0;
    p.x = b.x + nx * min;
    p.y = b.y + ny * min;
    resolveCircle(world.arena, p, p.r);
    if (TOUCHY.includes(b.state)) hurtPlayer(world, b.spec.contactDamage, b.x, b.y);
  }
  for (const z of world.zombies) {
    const zx = z.x - b.x;
    const zy = z.y - b.y;
    const zm = b.r + z.r;
    const z2 = zx * zx + zy * zy;
    if (z2 >= zm * zm || z2 < 1e-6) continue;
    const d = Math.sqrt(z2);
    z.x = b.x + (zx / d) * zm;
    z.y = b.y + (zy / d) * zm;
    resolveCircle(world.arena, z, z.r);
  }
}

function separate(world: World): void {
  const bs = world.bosses;
  for (let i = 0; i < bs.length; i++)
    for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i];
      const b = bs[j];
      if (a.state === 'dead' || b.state === 'dead') continue;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const min = a.r + b.r;
      let d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      if (d2 < 1e-6) {
        dx = 1;
        dy = 0;
        d2 = 1;
      }
      const d = Math.sqrt(d2);
      const push = ((min - d) * 0.5) / d;
      a.x -= dx * push;
      a.y -= dy * push;
      b.x += dx * push;
      b.y += dy * push;
      resolveCircle(world.arena, a, a.r);
      resolveCircle(world.arena, b, b.r);
    }
}

export function updateBosses(world: World, dt: number): void {
  const bs = world.bosses;
  if (bs.length > 0) {
    updateFlow(world);
    const M = world.tuning.boss.mods;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.state === 'dead') continue;
      b.stateTime += dt;
      b.sinceHurt += dt;
      if (b.spec.mod === 'regen' && b.sinceHurt >= M.regenDelay)
        b.hp = Math.min(b.maxHp, b.hp + M.regenPerSec * b.maxHp * dt);
      think(world, b, dt);
      collide(world, b);
    }
    separate(world);
  }
  updateShots(world, dt);
  updateMines(world, dt);
}

function updateShots(world: World, dt: number): void {
  const ss = world.bossShots;
  const p = world.player;
  for (let i = ss.length - 1; i >= 0; i--) {
    const s = ss[i];
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.life -= dt;
    let dead = s.life <= 0 || isSolidAt(world.arena, s.x, s.y);
    const rr = p.r + s.r;
    if (!dead && p.alive && (s.x - p.x) * (s.x - p.x) + (s.y - p.y) * (s.y - p.y) <= rr * rr) {
      hurtPlayer(world, s.dmg, s.x, s.y);
      dead = true;
    }
    if (dead) {
      ss[i] = ss[ss.length - 1];
      ss.pop();
      world.bossShotPool.push(s);
    }
  }
}

function updateMines(world: World, dt: number): void {
  const ms = world.bossMines;
  const p = world.player;
  let n = 0;
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i];
    m.fuse -= dt;
    if (m.fuse > 0) {
      ms[n++] = m;
      continue;
    }
    world.events.push({ type: 'bossMineBlast', x: m.x, y: m.y, radius: m.r });
    const reachR = m.r + p.r;
    if (p.alive && (p.x - m.x) * (p.x - m.x) + (p.y - m.y) * (p.y - m.y) <= reachR * reachR)
      hurtPlayer(world, m.dmg, m.x, m.y);
  }
  ms.length = n;
}

/** Доля пути, на которой пуля вошла в босса из последнего firstBossOnSegment */
export const bossSeg = { t: 2 };

export function firstBossOnSegment(
  world: World,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): Boss | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  let best: Boss | null = null;
  bossSeg.t = 2;
  for (const b of world.bosses) {
    if (b.state === 'dead') continue;
    const fx = b.x - x0;
    const fy = b.y - y0;
    const along = len2 > 0 ? (fx * dx + fy * dy) / len2 : 0;
    const t = along < 0 ? 0 : along > 1 ? 1 : along;
    const cx = fx - dx * t;
    const cy = fy - dy * t;
    const rr = b.r + radius;
    if (cx * cx + cy * cy > rr * rr) continue;
    const perp2 = fx * fx + fy * fy - along * along * len2;
    const enter = len2 > 0 ? Math.max(0, along - Math.sqrt(Math.max(0, rr * rr - perp2) / len2)) : 0;
    if (enter < bossSeg.t) {
      best = b;
      bossSeg.t = enter;
    }
  }
  return best;
}

/** angle — направление удара (рад): по нему считается, пришёл ли он в броню спереди */
export function damageBoss(world: World, b: Boss, dmg: number, by: DamageSource, angle: number): void {
  if (b.state === 'dead') return;
  const T = world.tuning.boss;
  // удар летит по angle, значит пришёл со стороны angle + π; спереди — в пределах дуги брони от взгляда босса
  const blocked =
    b.spec.mod === 'armored' && Math.abs(angleDiff(angle + Math.PI, b.angle)) <= T.mods.armorArcDeg * DEG * 0.5;
  const dealt = blocked ? dmg * T.mods.armorMul : dmg;
  b.hp -= dealt;
  b.sinceHurt = 0;
  world.events.push({
    type: 'bossHit',
    id: b.id,
    x: b.x - Math.cos(angle) * b.r,
    y: b.y - Math.sin(angle) * b.r,
    by,
    dmg: dealt,
    angle,
    blocked,
  });
  if (b.hp <= 0) {
    die(world, b, angle);
    return;
  }
  if (b.mini) return;
  const frac = b.hp / b.maxHp;
  const phase = frac <= T.common.phase2 ? 2 : frac <= T.common.phase1 ? 1 : 0;
  const enrage = b.spec.mod === 'enrage' && !b.enraged && frac <= T.mods.enrageAt;
  if (phase <= b.phase && !enrage) return;
  // пауза-рык: атака обрывается, после неё ритм чаще; из босса вытряхивает припасы
  if (phase > b.phase) dropSupplies(world, b);
  b.phase = Math.max(b.phase, phase);
  b.enraged = b.enraged || enrage;
  b.zone = null;
  b.attack = null;
  b.roll = 0;
  setState(b, 'roar');
  world.events.push({ type: 'bossPhase', id: b.id, x: b.x, y: b.y, phase: b.phase, enraged: b.enraged });
}

function dropSupplies(world: World, b: Boss): void {
  const n = Math.round(world.tuning.boss.common.phaseDrops);
  for (let i = 0; i < n * 2; i++) {
    const a = world.rng.next() * Math.PI * 2;
    let x = b.x + Math.cos(a) * (b.r + 14);
    let y = b.y + Math.sin(a) * (b.r + 14);
    if (isSolidAt(world.arena, x, y)) {
      x = b.x;
      y = b.y;
    }
    const kind = i % 2 === 0 ? 'shells' : 'uziAmmo';
    spawnPickup(world, kind, x, y);
    world.events.push({ type: 'drop', kind, x, y });
  }
}

function die(world: World, b: Boss, angle: number): void {
  const M = world.tuning.boss.mods;
  b.hp = 0;
  b.zone = null;
  setState(b, 'dead');
  world.stats.score += b.spec.score;
  const split = b.spec.mod === 'split' && !b.mini;
  const final = !split && !world.bosses.some((o) => o.state !== 'dead');
  world.events.push({ type: 'bossDied', id: b.id, x: b.x, y: b.y, angle, mini: b.mini, final, score: b.spec.score });
  if (!split) return;
  const n = world.rng.int(Math.round(M.splitMin), Math.round(M.splitMax));
  const start = world.rng.next() * Math.PI * 2;
  const weapons: BossWeapon[] = [b.spec.weapons[0]];
  for (let i = 0; i < n; i++) {
    const a = start + (i / n) * Math.PI * 2;
    const spec: BossSpec = {
      ...b.spec,
      weapons,
      mod: null,
      hp: Math.max(1, Math.round(b.spec.hp * M.splitHp)),
      radius: b.spec.radius * M.splitScale,
      contactDamage: Math.round(b.spec.contactDamage * MINI_DAMAGE),
      score: 0,
    };
    const m = spawnBoss(world, spec, b.x + Math.cos(a) * b.r * 0.7, b.y + Math.sin(a) * b.r * 0.7, true);
    resolveCircle(world.arena, m, m.r);
  }
}

export function removeDeadBosses(world: World): void {
  const bs = world.bosses;
  let n = 0;
  for (let i = 0; i < bs.length; i++) if (bs[i].state !== 'dead') bs[n++] = bs[i];
  bs.length = n;
}
