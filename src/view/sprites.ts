import * as Phaser from 'phaser';
import { addArt } from './art';

// Все спрайты рисуются кодом в палитре ART_BIBLE. Спрайт смотрит вправо (угол 0).
export const C = {
  K: '#0d0a14', // контур
  paper: '#f2e6c8',
  paperDark: '#c4b48a',
  yellow: '#ffd21f',
  red: '#e02b2b',
  green: '#7dff3a',
  greenMid: '#49c41f',
  greenDark: '#237a12',
  pink: '#ff3ea5',
  pinkDark: '#b0206c',
  wall: '#3d2a57',
  wallLight: '#57407a',
  floor: '#2a1b3d',
  floorDark: '#231633',
  metal: '#8d86a3',
};

export class Px {
  readonly data: (string | null)[];
  readonly w: number;
  readonly h: number;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Array<string | null>(w * h).fill(null);
  }
  set(x: number, y: number, c: string | null): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.data[y * this.w + x] = c;
  }
  get(x: number, y: number): string | null {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.data[y * this.w + x] : null;
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: string): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c);
      }
  }
  rect(x: number, y: number, w: number, h: number, c: string | null): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
  }
  line(x0: number, y0: number, x1: number, y1: number, c: string, thick = 1): void {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2 + 1;
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const y = y0 + ((y1 - y0) * i) / n;
      for (let t = 0; t < thick; t++) this.set(x, y + t, c);
    }
  }
  outline(c: string): void {
    const add: number[] = [];
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y) !== null) continue;
        if (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1))
          add.push(y * this.w + x);
      }
    for (const i of add) this.data[i] = c;
  }
  toTexture(scene: Phaser.Scene, key: string): void {
    if (scene.textures.exists(key)) return;
    const tex = scene.textures.createCanvas(key, this.w, this.h)!;
    const ctx = tex.getContext();
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        const c = this.data[y * this.w + x];
        if (c) {
          ctx.fillStyle = c;
          ctx.fillRect(x, y, 1, 1);
        }
      }
    tex.refresh();
  }
}

function player(): Px {
  const p = new Px(16, 16);
  p.ellipse(7, 7.5, 3.6, 5.6, C.paper); // плечи
  p.ellipse(6, 7.5, 2.2, 4.6, C.paperDark);
  p.rect(9, 3, 3, 2, C.paper); // руки вперёд
  p.rect(9, 11, 3, 2, C.paper);
  p.ellipse(7.5, 7.5, 3, 3, C.yellow); // каска
  p.rect(9, 6, 2, 4, C.yellow); // козырёк
  p.set(6, 6, C.paper);
  p.outline(C.K);
  return p;
}

interface ZombieShape {
  size: number;
  bodyRx: number;
  bodyRy: number;
  headR: number;
  headX: number; // смещение головы вперёд от центра
  armLen: number;
  armY: number; // разнос рук от оси
  armBack?: boolean;
}

function zombie(s: ZombieShape): Px {
  const p = new Px(s.size, s.size);
  const c = (s.size - 1) / 2;
  p.ellipse(c - 1, c, s.bodyRx, s.bodyRy, C.greenDark);
  p.ellipse(c - 1 + s.bodyRx * 0.25, c, s.bodyRx * 0.6, s.bodyRy * 0.75, C.greenMid);
  const ax = s.armBack ? c - 1 - s.armLen : c + 1;
  for (const side of [-1, 1]) {
    const y = Math.round(c + side * s.armY);
    p.rect(Math.round(ax), y, s.armLen, 1, C.green);
    p.set(Math.round(ax) + (s.armBack ? 0 : s.armLen), y, C.green);
    if (s.size > 16) p.rect(Math.round(ax), y + (side < 0 ? 1 : -1), s.armLen, 1, C.greenMid);
  }
  p.ellipse(c + s.headX, c, s.headR, s.headR, C.green);
  const ex = Math.round(c + s.headX + s.headR * 0.45);
  p.set(ex, Math.round(c - s.headR * 0.45), C.K); // глаза
  p.set(ex, Math.round(c + s.headR * 0.45), C.K);
  p.outline(C.K);
  return p;
}

const ZOMBIES: Record<string, ZombieShape> = {
  shambler: { size: 16, bodyRx: 3.2, bodyRy: 4.6, headR: 2.6, headX: 1.5, armLen: 5, armY: 3.4 },
  runner: { size: 16, bodyRx: 4.2, bodyRy: 2.6, headR: 2.1, headX: 3.4, armLen: 4, armY: 2.4, armBack: true },
  fatty: { size: 26, bodyRx: 8.6, bodyRy: 9.4, headR: 2.8, headX: 5, armLen: 6, armY: 7.4 },
  spitter: { size: 16, bodyRx: 2.6, bodyRy: 3, headR: 4.4, headX: 1.2, armLen: 2, armY: 3.6 },
};

function weapon(kind: 'crowbar' | 'shotgun' | 'uzi'): Px {
  const p = new Px(16, 8);
  if (kind === 'crowbar') {
    p.line(1, 4, 12, 4, C.red, 1);
    p.set(13, 3, C.red);
    p.set(14, 2, C.red);
    p.set(13, 2, C.red);
    p.set(0, 5, C.red);
  } else if (kind === 'shotgun') {
    p.rect(1, 3, 4, 3, C.paperDark);
    p.rect(5, 3, 9, 1, C.metal);
    p.rect(5, 4, 8, 1, C.metal);
    p.rect(6, 5, 3, 1, C.paperDark);
  } else {
    p.rect(3, 3, 7, 2, C.metal);
    p.rect(4, 5, 2, 3, C.metal);
    p.rect(7, 5, 1, 2, C.metal);
    p.rect(10, 3, 2, 1, C.metal);
  }
  p.outline(C.K);
  return p;
}

/** Находки — три разных ящика: силуэт говорит, что внутри, раньше чем значок. */
function pickup(icon: 'medkit' | 'shells' | 'uziAmmo'): Px {
  if (icon === 'medkit') {
    // квадратная аптечка с крупным крестом и ручкой
    const p = new Px(15, 15);
    p.rect(5, 0, 5, 2, C.pinkDark);
    p.rect(1, 2, 13, 12, C.pink);
    p.rect(1, 12, 13, 2, C.pinkDark);
    p.rect(6, 4, 3, 8, C.paper);
    p.rect(3, 7, 9, 3, C.paper);
    p.outline(C.K);
    return p;
  }
  if (icon === 'shells') {
    // широкая низкая коробка: три патрона дроби стоят в ряд
    const p = new Px(18, 12);
    p.rect(1, 3, 16, 8, C.pink);
    p.rect(1, 9, 16, 2, C.pinkDark);
    for (const x of [3, 8, 13]) {
      p.rect(x, 1, 3, 6, C.paper);
      p.rect(x, 7, 3, 2, C.yellow);
    }
    p.outline(C.K);
    return p;
  }
  // высокий узкий магазин узи: лесенка мелких патронов
  const p = new Px(11, 17);
  p.rect(2, 1, 7, 15, C.pink);
  p.rect(2, 14, 7, 2, C.pinkDark);
  for (let y = 3; y <= 11; y += 2) {
    p.rect(3, y, 3, 1, C.yellow);
    p.rect(6, y, 2, 1, C.paper);
  }
  p.outline(C.K);
  return p;
}

function crate(): Px {
  const p = new Px(16, 16);
  p.rect(1, 1, 14, 14, C.wallLight);
  p.rect(2, 2, 12, 12, C.wall);
  p.line(2, 2, 13, 13, C.wallLight);
  p.line(13, 2, 2, 13, C.wallLight);
  p.rect(5, 4, 6, 8, C.wall);
  // трафаретный «?»
  for (const [x, y] of [
    [6, 5],
    [7, 4],
    [8, 4],
    [9, 5],
    [9, 6],
    [8, 7],
    [7, 8],
    [7, 9],
    [7, 11],
  ])
    p.set(x, y, C.yellow);
  p.outline(C.pink);
  return p;
}

/** Обломки вскрытого ящика: остаются на полу, без розового контура — забирать уже нечего */
function crateDebris(): Px {
  const p = new Px(18, 18);
  p.line(2, 5, 8, 3, C.wallLight, 2);
  p.line(10, 13, 16, 11, C.wallLight, 2);
  p.line(3, 12, 7, 15, C.wall, 2);
  p.line(11, 3, 15, 7, C.wall, 2);
  p.rect(7, 8, 4, 3, C.wall);
  for (const [x, y] of [
    [1, 9],
    [6, 1],
    [16, 15],
    [13, 16],
    [9, 6],
    [14, 9],
  ])
    p.set(x, y, C.wallLight);
  p.outline(C.K);
  return p;
}

function grenade(): Px {
  const p = new Px(9, 10);
  p.ellipse(4, 6, 3, 3, C.greenDark);
  p.rect(3, 1, 3, 2, C.metal);
  p.set(6, 1, C.yellow);
  p.set(3, 5, C.greenMid);
  p.outline(C.K);
  return p;
}

function dealMachine(): Px {
  const p = new Px(16, 22);
  p.rect(2, 1, 12, 20, C.wallLight);
  p.rect(3, 3, 10, 7, C.K);
  p.rect(4, 4, 8, 1, C.yellow);
  p.rect(4, 6, 8, 1, C.red);
  p.rect(4, 8, 8, 1, C.yellow);
  p.rect(3, 12, 10, 3, C.paper);
  p.rect(5, 17, 6, 2, C.K);
  p.outline(C.pink);
  return p;
}

function tiles(scene: Phaser.Scene): void {
  const floor = new Px(16, 16);
  floor.rect(0, 0, 16, 16, C.floor);
  floor.rect(0, 15, 16, 1, C.floorDark);
  floor.rect(15, 0, 1, 16, C.floorDark);
  floor.toTexture(scene, 'tile-floor');
  const floor2 = new Px(16, 16);
  floor2.rect(0, 0, 16, 16, C.floor);
  floor2.rect(0, 15, 16, 1, C.floorDark);
  floor2.rect(15, 0, 1, 16, C.floorDark);
  for (const [x, y] of [
    [3, 4],
    [4, 4],
    [10, 9],
    [11, 10],
    [6, 12],
  ])
    floor2.set(x, y, C.floorDark);
  floor2.toTexture(scene, 'tile-floor2');
  const wall = new Px(16, 16);
  wall.rect(0, 0, 16, 16, C.wall);
  wall.rect(0, 0, 16, 2, C.wallLight);
  wall.rect(0, 14, 16, 2, C.K);
  wall.rect(0, 7, 16, 1, C.floor);
  wall.rect(7, 0, 1, 7, C.floor);
  wall.rect(3, 8, 1, 6, C.floor);
  wall.rect(11, 8, 1, 6, C.floor);
  wall.toTexture(scene, 'tile-wall');
  const hazard = new Px(16, 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if ((x + y) % 8 < 4) hazard.set(x, y, C.yellow);
  hazard.toTexture(scene, 'tile-hazard');
}

function soft(scene: Phaser.Scene, key: string, size: number, inner: string, outer: string): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, size, size)!;
  const ctx = tex.getContext();
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  tex.refresh();
}

function blot(seed: number): Px {
  const p = new Px(20, 20);
  let s = seed * 9301 + 49297;
  const r = (): number => (s = (s * 9301 + 49297) % 233280) / 233280;
  p.ellipse(10, 10, 3 + r() * 2, 3 + r() * 2, C.greenDark);
  for (let i = 0; i < 6; i++) {
    const a = r() * Math.PI * 2;
    const d = 3 + r() * 5;
    p.ellipse(10 + Math.cos(a) * d, 10 + Math.sin(a) * d, 1 + r() * 1.6, 1 + r() * 1.6, C.greenDark);
  }
  for (let i = 0; i < 5; i++) p.set(10 + (r() - 0.5) * 16, 10 + (r() - 0.5) * 16, C.greenDark);
  p.ellipse(9, 9, 1.5, 1.5, C.greenMid);
  return p;
}

export const BLOT_VARIANTS = 6;

/** Создаёт все текстуры игры; вызывать один раз в create() первой сцены. */
export function buildTextures(scene: Phaser.Scene): void {
  // рисованный спрайт, если картинка загрузилась; иначе — прежний, кодом
  const make = (key: string, draw: () => Px): void => {
    if (!addArt(scene, key)) draw().toTexture(scene, key);
  };
  make('player', player);
  // герой с оружием в руках — только картинками; нет картинки — прежний герой и отдельный ствол
  for (const k of ['crowbar', 'shotgun', 'uzi']) addArt(scene, `player-${k}`);
  for (const k of ['stand', 'stride']) addArt(scene, `legs-${k}`);
  for (const k in ZOMBIES) make(`z-${k}`, () => zombie(ZOMBIES[k]));
  for (const k of ['crowbar', 'shotgun', 'uzi'] as const) make(`w-${k}`, () => weapon(k));
  for (const k of ['medkit', 'shells', 'uziAmmo'] as const) make(`p-${k}`, () => pickup(k));
  make('crate', crate);
  crateDebris().toTexture(scene, 'crate-debris');
  make('grenade', grenade);
  make('deal', dealMachine);
  for (let i = 0; i < BLOT_VARIANTS; i++) blot(i + 1).toTexture(scene, `blot-${i}`);
  tiles(scene);
  soft(scene, 'halo-green', 48, 'rgba(125,255,58,0.55)', 'rgba(125,255,58,0)');
  soft(scene, 'halo-pink', 48, 'rgba(255,62,165,0.7)', 'rgba(255,62,165,0)');
  soft(scene, 'halo-paper', 64, 'rgba(242,230,200,0.9)', 'rgba(242,230,200,0)');
  const px = new Px(2, 2);
  px.rect(0, 0, 2, 2, '#ffffff');
  px.toTexture(scene, 'px');
}
