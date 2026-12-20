import { createRng } from '../core/rng';
import light from '../data/tuning/light.json';
import tuning from '../data/tuning/menu.json';
import { artImage } from '../view/art';
import { C } from '../view/sprites';
import { HERO_CX, HERO_CY, heroTip } from '../view/worldView';

type Kind = 'shambler' | 'runner' | 'fatty' | 'spitter';
const KINDS: Kind[] = ['shambler', 'runner', 'fatty', 'spitter'];
/** Кто в ряду портретов: герой меняет оружие, босс — шасси */
export const CAST = ['you', 'shambler', 'runner', 'fatty', 'spitter', 'boss'] as const;
const HERO_KEYS = ['player-shotgun', 'player-crowbar', 'player-uzi'];
const BOSS_KEYS = ['boss-brute', 'boss-crawler', 'boss-cyborg', 'boss-truck'];
const B = tuning.backdrop;
const M = tuning.minis;
/** рисованные спрайты — по 2 текселя на игровой пиксель */
const TEXEL = 0.5;
const TILE = 16;
const TAU = Math.PI * 2;
const BLOT_VARIANTS = 6;
/** точка вращения зомби по длине спрайта — как в игре */
const Z_ORIGIN = 0.42;
const GLOW: Record<string, string> = { you: '255,210,31', boss: '224,43,43' };
const ZOMBIE_GLOW = '125,255,58';

interface Zombie {
  kind: Kind;
  x: number;
  y: number;
  a: number;
  phase: number;
}
interface Blot {
  x: number;
  y: number;
  v: number;
  rot: number;
  scale: number;
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Картинка с точкой вращения (ox, oy) в текселях — в точку (x, y); sx — вдоль взгляда, sy — поперёк */
function sprite(
  g: CanvasRenderingContext2D,
  img: CanvasImageSource,
  x: number,
  y: number,
  rot: number,
  k: number,
  ox: number,
  oy: number,
  sx = 1,
  sy = 1,
): void {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(k * sx, k * sy);
  g.drawImage(img, -ox, -oy);
  g.restore();
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Клякса слизи на полу — как пятна от убитых в игре */
function blotSprite(seed: number): HTMLCanvasElement {
  const [c, g] = canvas(20, 20);
  const r = createRng(seed);
  const dot = (x: number, y: number, rad: number): void => {
    g.beginPath();
    g.arc(x, y, rad, 0, TAU);
    g.fill();
  };
  g.fillStyle = C.greenDark;
  dot(10, 10, 3 + r.next() * 2);
  for (let i = 0; i < 6; i++) {
    const a = r.next() * TAU;
    const d = 3 + r.next() * 5;
    dot(10 + Math.cos(a) * d, 10 + Math.sin(a) * d, 1 + r.next() * 1.6);
  }
  for (let i = 0; i < 5; i++) g.fillRect(10 + (r.next() - 0.5) * 16, 10 + (r.next() - 0.5) * 16, 1, 1);
  g.fillStyle = C.greenMid;
  dot(9, 9, 1.5);
  return c;
}

function haloSprite(rgb: string): HTMLCanvasElement {
  const [c, g] = canvas(32, 32);
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, `rgba(${rgb},1)`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return c;
}

function wallTile(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.fillStyle = C.wall;
  g.fillRect(x, y, TILE, TILE);
  g.fillStyle = C.wallLight;
  g.fillRect(x, y, TILE, 2);
  g.fillStyle = C.K;
  g.fillRect(x, y + 14, TILE, 2);
  g.fillStyle = C.floor;
  g.fillRect(x, y + 7, TILE, 1);
  g.fillRect(x + 7, y, 1, 7);
  g.fillRect(x + 3, y + 8, 1, 6);
  g.fillRect(x + 11, y + 8, 1, 6);
}

/**
 * Живое меню: за плакатом тихо идёт бой (герой бродит по арене и отстреливает зомби, фонарик режет темноту),
 * в ряду портретов покачиваются герой, четыре зомби и босс. Всё — обычный 2D-канвас из тех же картинок, что в игре,
 * 30 кадров в секунду в разрешении игры; размытие и затемнение — CSS. Картинки ещё не загрузились — пока только пол.
 */
export function startMenuLive(bg: HTMLCanvasElement): { minis(list: HTMLCanvasElement[]): void; destroy(): void } {
  const g = bg.getContext('2d')!;
  const [floor, fg] = canvas(1, 1);
  const [dark, dg] = canvas(1, 1);
  const blotImgs = Array.from({ length: BLOT_VARIANTS }, (_, i) => blotSprite(i + 1));
  const zHalo = haloSprite(ZOMBIE_GLOW);
  const rng = createRng(7);
  const W = B.width;
  let H = Math.round((W * 9) / 16);
  let time = 0;
  let minis: HTMLCanvasElement[] = [];
  const zs: Zombie[] = [];
  const blots: Blot[] = [];
  const hero = { x: W / 2, y: H / 2, aim: 0, walk: 0, cd: 1, flash: 0 };
  const shot = { x0: 0, y0: 0, x1: 0, y1: 0, t: 0 };

  const total = KINDS.reduce((s, k) => s + B.weights[k], 0);
  const pickKind = (): Kind => {
    let r = rng.next() * total;
    for (const k of KINDS) if ((r -= B.weights[k]) < 0) return k;
    return 'shambler';
  };
  /** зомби выходит из-за края экрана */
  const fromEdge = (z: Zombie): void => {
    const side = rng.int(0, 3);
    const m = 14;
    z.x = side === 0 ? -m : side === 1 ? W + m : rng.next() * W;
    z.y = side === 2 ? -m : side === 3 ? H + m : rng.next() * H;
    z.kind = pickKind();
    z.a = Math.atan2(hero.y - z.y, hero.x - z.x);
  };
  for (let i = 0; i < B.zombies; i++)
    zs.push({ kind: pickKind(), x: rng.next() * W, y: rng.next() * H, a: rng.next() * TAU, phase: rng.next() * TAU });

  const paintFloor = (): void => {
    fg.fillStyle = C.floor;
    fg.fillRect(0, 0, W, H);
    fg.fillStyle = C.floorDark;
    for (let x = TILE - 1; x < W; x += TILE) fg.fillRect(x, 0, 1, H);
    for (let y = TILE - 1; y < H; y += TILE) fg.fillRect(0, y, W, 1);
    const r = createRng(3);
    const cols = Math.ceil(W / TILE);
    const rows = Math.ceil(H / TILE);
    for (let i = 0; i < 9; i++) {
      const cx = r.int(0, cols - 1);
      const cy = r.int(0, rows - 1);
      const long = r.int(1, 3);
      const across = r.chance(0.5);
      for (let j = 0; j < long; j++) wallTile(fg, (cx + (across ? j : 0)) * TILE, (cy + (across ? 0 : j)) * TILE);
    }
  };
  const resize = (): void => {
    H = Math.round(Math.min(W * 1.2, Math.max(W * 0.4, (W * innerHeight) / Math.max(1, innerWidth))));
    for (const c of [bg, floor, dark]) {
      c.width = W;
      c.height = H;
    }
    paintFloor();
  };

  const step = (dt: number): void => {
    time += dt;
    // герой бродит восьмёркой по всей арене: виден то с одного края плаката, то с другого
    const hx = W / 2 + Math.sin(time * B.heroPace) * W * B.heroPathX;
    const hy = H / 2 + Math.sin(time * B.heroPace * 1.7 + 1) * H * B.heroPathY;
    hero.walk = Math.atan2(hy - hero.y, hx - hero.x);
    hero.x = hx;
    hero.y = hy;
    let target: Zombie | null = null;
    let best = B.range;
    for (const z of zs) {
      const to = Math.atan2(hero.y - z.y, hero.x - z.x);
      const d = Math.hypot(hero.x - z.x, hero.y - z.y);
      // плевун держит дистанцию, остальные идут на героя, покачиваясь
      const back = z.kind === 'spitter' && d < B.range * 0.7 ? Math.PI : 0;
      z.a += wrap(to + back + Math.sin(time * B.wander + z.phase) * 0.7 - z.a) * Math.min(1, dt * 3);
      z.x += Math.cos(z.a) * B.speed[z.kind] * dt;
      z.y += Math.sin(z.a) * B.speed[z.kind] * dt;
      if (d < best) {
        best = d;
        target = z;
      }
    }
    // зомби не слипаются в одну кучу
    for (let i = 0; i < zs.length; i++)
      for (let j = i + 1; j < zs.length; j++) {
        const a = zs[i];
        const b = zs[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const min = a.kind === 'fatty' || b.kind === 'fatty' ? 16 : 10;
        if (d > 0.01 && d < min) {
          const push = (min - d) / 2 / d;
          a.x -= dx * push;
          a.y -= dy * push;
          b.x += dx * push;
          b.y += dy * push;
        }
      }
    const aimTo = target ? Math.atan2(target.y - hero.y, target.x - hero.x) : hero.walk;
    hero.aim += wrap(aimTo - hero.aim) * Math.min(1, dt * 8);
    hero.cd -= dt;
    hero.flash -= dt;
    shot.t -= dt;
    if (target && hero.cd <= 0 && Math.abs(wrap(aimTo - hero.aim)) < 0.25) {
      hero.cd = B.reload;
      hero.flash = B.flash;
      const tip = muzzle();
      shot.x0 = tip.x;
      shot.y0 = tip.y;
      shot.x1 = target.x;
      shot.y1 = target.y;
      shot.t = B.flash;
      blots.push({
        x: target.x,
        y: target.y,
        v: rng.int(0, BLOT_VARIANTS - 1),
        rot: rng.next() * TAU,
        scale: target.kind === 'fatty' ? 2.2 : 1,
      });
      if (blots.length > B.blots) blots.shift();
      fromEdge(target);
    }
  };

  /** поворот корпуса и конец ствола — как у героя в игре */
  const bodyRot = (): number => {
    if (!artImage('player-shotgun')) return hero.aim;
    const tip = heroTip('player-shotgun');
    return hero.aim - 0.5 * Math.atan2(tip.y, tip.x);
  };
  const muzzle = (): { x: number; y: number } => {
    const tip = artImage('player-shotgun') ? heroTip('player-shotgun') : { x: 20, y: 0 };
    const r = bodyRot();
    return {
      x: hero.x + Math.cos(r) * tip.x - Math.sin(r) * tip.y,
      y: hero.y + Math.sin(r) * tip.x + Math.cos(r) * tip.y,
    };
  };

  const drawBackdrop = (): void => {
    g.imageSmoothingEnabled = false;
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.drawImage(floor, 0, 0);
    g.globalAlpha = 0.85;
    for (const b of blots) sprite(g, blotImgs[b.v], b.x, b.y, b.rot, b.scale * 0.8, 10, 10);
    g.globalAlpha = 1;
    for (const z of zs) {
      const img = artImage(`z-${z.kind}`);
      if (!img) continue;
      const phase = time * 6 + z.phase;
      const bob = (z.kind === 'fatty' ? 0.07 : 0.04) * Math.sin(phase * 2);
      sprite(
        g,
        img,
        z.x,
        z.y,
        z.a + Math.sin(phase) * 0.1,
        TEXEL,
        img.width * Z_ORIGIN,
        img.height / 2,
        1 + bob,
        1 - bob,
      );
    }
    const legs = artImage('legs-stand');
    const body = artImage('player-shotgun');
    if (legs && body) {
      sprite(
        g,
        legs,
        hero.x - Math.cos(hero.aim) * 2,
        hero.y - Math.sin(hero.aim) * 2,
        hero.aim,
        TEXEL,
        legs.width / 2,
        legs.height / 2,
      );
      sprite(g, body, hero.x, hero.y, bodyRot(), TEXEL, HERO_CX, HERO_CY);
    }

    // темнота с дырами: круг вокруг героя и конус фонарика; вспышка выстрела на миг подсвечивает всё
    dg.globalCompositeOperation = 'source-over';
    dg.clearRect(0, 0, W, H);
    dg.fillStyle = `rgba(${light.color},${B.dark * (hero.flash > 0 ? 0.45 : 1)})`;
    dg.fillRect(0, 0, W, H);
    dg.globalCompositeOperation = 'destination-out';
    const R = B.lightRadius;
    const round = dg.createRadialGradient(hero.x, hero.y, 0, hero.x, hero.y, R);
    round.addColorStop(0, 'rgba(0,0,0,0.9)');
    round.addColorStop(1, 'rgba(0,0,0,0)');
    dg.fillStyle = round;
    dg.fillRect(hero.x - R, hero.y - R, R * 2, R * 2);
    const L = B.coneLength;
    const half = (B.coneHalfDeg * Math.PI) / 180;
    const cone = dg.createRadialGradient(hero.x, hero.y, 0, hero.x, hero.y, L);
    cone.addColorStop(0, 'rgba(0,0,0,0.85)');
    cone.addColorStop(1, 'rgba(0,0,0,0)');
    dg.fillStyle = cone;
    dg.beginPath();
    dg.moveTo(hero.x, hero.y);
    dg.arc(hero.x, hero.y, L, hero.aim - half, hero.aim + half);
    dg.closePath();
    dg.fill();
    g.drawImage(dark, 0, 0);

    // зелёное свечение зомби и выстрел — поверх темноты, как в игре
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.22;
    for (const z of zs) {
      const r = z.kind === 'fatty' ? 22 : 13;
      g.drawImage(zHalo, z.x - r, z.y - r, r * 2, r * 2);
    }
    if (shot.t > 0) {
      const k = shot.t / B.flash;
      g.globalAlpha = k;
      g.strokeStyle = C.paper;
      g.lineWidth = 1;
      const a = Math.atan2(shot.y1 - shot.y0, shot.x1 - shot.x0);
      const d = Math.hypot(shot.x1 - shot.x0, shot.y1 - shot.y0);
      g.beginPath();
      for (const spread of [-0.07, 0, 0.07]) {
        g.moveTo(shot.x0, shot.y0);
        g.lineTo(shot.x0 + Math.cos(a + spread) * d, shot.y0 + Math.sin(a + spread) * d);
      }
      g.stroke();
      g.fillStyle = C.yellow;
      g.beginPath();
      g.arc(shot.x0, shot.y0, 4 * k + 1, 0, TAU);
      g.fill();
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  };

  const halos = new Map<string, HTMLCanvasElement>();
  const drawMinis = (): void => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const swap = Math.floor(time / M.swapSeconds);
    minis.forEach((c, i) => {
      const who = c.dataset.who ?? 'you';
      const S = Math.round(c.clientWidth * dpr);
      if (!S) return;
      if (c.width !== S) c.width = c.height = S;
      const m = c.getContext('2d')!;
      m.imageSmoothingEnabled = false;
      m.fillStyle = C.floor;
      m.fillRect(0, 0, S, S);
      m.fillStyle = C.floorDark;
      const line = Math.max(1, Math.round(S / 48));
      for (let p = Math.round(S * 0.3); p < S; p += Math.round(S * 0.42)) {
        m.fillRect(p, 0, line, S);
        m.fillRect(0, p, S, line);
      }
      const rgb = GLOW[who] ?? ZOMBIE_GLOW;
      let halo = halos.get(rgb);
      if (!halo) halos.set(rgb, (halo = haloSprite(rgb)));
      m.globalAlpha = 0.3 + 0.08 * Math.sin(time * 2 + i);
      m.drawImage(halo, 0, 0, S, S);
      m.globalAlpha = 1;

      const key =
        who === 'you'
          ? HERO_KEYS[swap % HERO_KEYS.length]
          : who === 'boss'
            ? BOSS_KEYS[swap % BOSS_KEYS.length]
            : `z-${who}`;
      const img = artImage(key);
      if (!img) return;
      const hero = who === 'you';
      const ox = hero ? HERO_CX : who === 'boss' ? img.width / 2 : img.width * Z_ORIGIN;
      const oy = hero ? HERO_CY : img.height / 2;
      // смотрит вверх: длина спрайта ложится по вертикали; рамку картинки — в центр портрета
      const k = ((hero ? M.heroFill : M.fill) * S) / Math.max(img.width, img.height);
      const cx = S / 2 - ((img.height - oy - oy) * k) / 2;
      const cy = S / 2 + ((img.width - ox - ox) * k) / 2;
      const pace = who === 'runner' ? 9 : who === 'fatty' ? 4 : 6;
      const ph = time * pace + i * 1.3;
      const bob = hero ? 0 : M.bob * Math.sin(ph * 2) * (who === 'fatty' ? 1.6 : 1);
      const rot = -Math.PI / 2 + Math.sin(time * 1.3 + i) * M.sway * (hero ? 0.6 : 1);
      if (hero) {
        const legs = artImage('legs-stand');
        // ноги на 2 игровых пикселя позади точки вращения, как в игре
        if (legs) sprite(m, legs, cx, cy + 4 * k, rot, k, legs.width / 2, legs.height / 2);
      }
      sprite(m, img, cx, cy, rot, k, ox, oy, 1 + bob, 1 - bob);
    });
  };

  let raf = 0;
  let last = performance.now();
  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    const dt = (now - last) / 1000;
    if (dt < 1 / B.fps - 0.004) return;
    last = now;
    step(Math.min(0.1, dt));
    drawBackdrop();
    drawMinis();
  };
  resize();
  addEventListener('resize', resize);
  raf = requestAnimationFrame(frame);

  return {
    minis(list) {
      minis = list;
      drawMinis();
    },
    destroy() {
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
    },
  };
}
