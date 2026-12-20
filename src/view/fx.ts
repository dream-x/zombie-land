import * as Phaser from 'phaser';
import { CELL } from '../core/config';
import { isSolidAt } from '../systems/world';
import type { Arena } from '../systems/world';
import { C, Px } from './sprites';

const TAU = Math.PI * 2;
/** слой пятен не больше предела текстуры WebGL; город — до 2400 px */
const MAX_LAYER = 4096;
/** радиус текстуры дуги монтировки, игровые px */
export const ARC_R = 24;
/** дуга: длина кадра, °, и толщина, px; третий кадр — рваный след */
export const ARC_FRAMES = [
  { deg: 40, th: 2 },
  { deg: 75, th: 4 },
  { deg: 95, th: 3 },
];
export const SPLAT_VARIANTS = 4;

/** Мелкие текстуры отклика оружия в игровых пикселях: вспышки, дуга, гильзы, ошмётки, брызги */
export function buildFxTextures(scene: Phaser.Scene): void {
  // вспышка дула: два кадра-звезды, ось +x — по выстрелу; центр звезды — в (5, 5) у большой, (3, 3) у малой
  const big0 = new Px(15, 11);
  big0.rect(0, 5, 15, 1, C.yellow);
  big0.rect(2, 4, 9, 3, C.yellow);
  big0.rect(5, 0, 1, 11, C.yellow);
  big0.rect(4, 2, 3, 7, C.yellow);
  for (const [x, y] of [[2, 2], [8, 2], [2, 8], [8, 8], [12, 3], [12, 7]]) big0.set(x, y, C.yellow);
  big0.ellipse(5, 5, 1.6, 1.6, C.paper);
  big0.toTexture(scene, 'muz-0');
  const big1 = new Px(15, 11);
  big1.line(1, 1, 9, 9, C.yellow);
  big1.line(1, 9, 9, 1, C.yellow);
  big1.rect(3, 5, 10, 1, C.yellow);
  big1.ellipse(5, 5, 2.4, 2.4, C.yellow);
  big1.ellipse(5, 5, 1.2, 1.2, C.paper);
  for (const [x, y] of [[14, 5], [11, 2], [11, 8]]) big1.set(x, y, C.yellow);
  big1.toTexture(scene, 'muz-1');
  const small0 = new Px(9, 7);
  small0.rect(0, 3, 9, 1, C.yellow);
  small0.rect(3, 0, 1, 7, C.yellow);
  small0.rect(2, 2, 3, 3, C.yellow);
  small0.set(3, 3, C.paper);
  small0.toTexture(scene, 'muzs-0');
  const small1 = new Px(9, 7);
  small1.line(1, 1, 5, 5, C.yellow);
  small1.line(1, 5, 5, 1, C.yellow);
  small1.rect(3, 3, 5, 1, C.yellow);
  small1.set(3, 3, C.paper);
  small1.set(8, 3, C.yellow);
  small1.toTexture(scene, 'muzs-1');

  // дуга монтировки: серп с толстым передним краем и тонким хвостом; ось +x — середина кадра
  const S = ARC_R * 2 + 3;
  const c = (S - 1) / 2;
  ARC_FRAMES.forEach((f, k) => {
    const p = new Px(S, S);
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const dx = x - c;
        const dy = y - c;
        const a = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (Math.abs(a) > f.deg / 2) continue;
        const u = (a + f.deg / 2) / f.deg; // 0 — хвост, 1 — передний край
        const th = Math.max(1, f.th * Math.min(1, u / 0.7));
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r > ARC_R + 0.5 || r < ARC_R + 0.5 - th) continue;
        if (k === 2 && u < 0.5 && (x + y) % 2 === 0) continue; // след рвётся
        p.set(x, y, r < ARC_R + 1.5 - th && th > 1 ? C.yellow : C.paper);
      }
    p.toTexture(scene, `arc-${k}`);
  });

  // ошмётки: белые куски с контуром, цвет — тинтом (контур остаётся тёмным)
  const W = '#ffffff';
  const g0 = new Px(5, 4);
  g0.rect(1, 1, 3, 2, W);
  g0.outline(C.K);
  g0.toTexture(scene, 'gib-0');
  const g1 = new Px(5, 5);
  g1.rect(1, 1, 2, 3, W);
  g1.set(3, 2, W);
  g1.outline(C.K);
  g1.toTexture(scene, 'gib-1');
  const g2 = new Px(4, 4);
  g2.rect(1, 1, 2, 2, W);
  g2.outline(C.K);
  g2.toTexture(scene, 'gib-2');

  // брызги на полу от упавших кусков: белые, цвет — тинтом
  for (let i = 0; i < SPLAT_VARIANTS; i++) {
    const p = new Px(7, 7);
    let s = (i + 3) * 7919;
    const r = (): number => (s = (s * 9301 + 49297) % 233280) / 233280;
    p.ellipse(3, 3, 1 + r(), 1 + r(), W);
    for (let j = 0; j < 4; j++) p.set(3 + (r() - 0.5) * 6.5, 3 + (r() - 0.5) * 6.5, W);
    p.toTexture(scene, `splat-${i}`);
  }

  // гильзы: красная дробовая с латунным донцем и латунная от узи
  const sh = new Px(4, 2);
  sh.rect(0, 0, 3, 2, C.red);
  sh.rect(3, 0, 1, 2, C.yellow);
  sh.toTexture(scene, 'shell-shotgun');
  const su = new Px(3, 1);
  su.rect(0, 0, 2, 1, C.yellow);
  su.set(2, 0, C.paperDark);
  su.toTexture(scene, 'shell-uzi');
}

interface Bit {
  img: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  vr: number;
  /** подскок над полом, px, и его скорость */
  h: number;
  vh: number;
  age: number;
  life: number;
  /** цвет брызг, когда кусок ляжет; -1 — гильза: лежит и гаснет */
  splat: number;
}

export interface ThrowOpts {
  key: string;
  tint: number;
  angle: number;
  speed: number;
  spin: number;
  life: number;
  hop: number;
  splat: number;
}

export interface BitFeel {
  drag: number;
  bounce: number;
  gravity: number;
  /** гильза гаснет за последние fade с жизни */
  fade: number;
}

/** Пул летящих кусочков (гильзы, ошмётки): крутятся, тормозят, отскакивают от стен; старые перезаписываются */
export class Bits {
  private readonly pool: Bit[] = [];
  private next = 0;

  constructor(scene: Phaser.Scene, cap: number, depth: number) {
    for (let i = 0; i < cap; i++) {
      const img = scene.add.image(0, 0, 'px').setDepth(depth).setVisible(false);
      this.pool.push({ img, vx: 0, vy: 0, vr: 0, h: 0, vh: 0, age: 0, life: 0, splat: -1 });
    }
  }

  throw(x: number, y: number, o: ThrowOpts): void {
    const b = this.pool[this.next];
    this.next = (this.next + 1) % this.pool.length;
    b.vx = Math.cos(o.angle) * o.speed;
    b.vy = Math.sin(o.angle) * o.speed;
    b.vr = o.spin;
    b.h = 0;
    b.vh = o.hop;
    b.age = 0;
    b.life = o.life;
    b.splat = o.splat;
    b.img
      .setTexture(o.key)
      .setTint(o.tint)
      .setPosition(x, y)
      .setRotation(Math.random() * TAU)
      .setScale(1)
      .setAlpha(1)
      .setVisible(true);
  }

  update(dt: number, arena: Arena, f: BitFeel, stains: Stains): void {
    const drag = Math.exp(-f.drag * dt);
    for (const b of this.pool) {
      if (b.life <= 0) continue;
      b.age += dt;
      const img = b.img;
      if (b.age >= b.life) {
        b.life = 0;
        img.setVisible(false);
        if (b.splat >= 0)
          stains.stamp(`splat-${Math.floor(Math.random() * SPLAT_VARIANTS)}`, img.x, img.y, Math.random() * TAU, 1, b.splat, 0.7);
        continue;
      }
      if (b.h > 0 || b.vh !== 0) {
        b.vh -= f.gravity * dt;
        b.h += b.vh * dt;
        if (b.h <= 0) {
          // удар об пол: маленький отскок, кручение гаснет
          b.h = 0;
          b.vh = b.vh < -f.gravity * 0.08 ? -b.vh * 0.35 : 0;
          b.vr *= 0.5;
        }
      }
      if (b.vx * b.vx + b.vy * b.vy > 1) {
        const nx = img.x + b.vx * dt;
        if (isSolidAt(arena, nx, img.y)) b.vx *= -f.bounce;
        else img.x = nx;
        const ny = img.y + b.vy * dt;
        if (isSolidAt(arena, img.x, ny)) b.vy *= -f.bounce;
        else img.y = ny;
        b.vx *= drag;
        b.vy *= drag;
        b.vr *= drag;
        img.rotation += b.vr * dt;
      }
      const left = b.life - b.age;
      img.setScale(1 + b.h * 0.03).setAlpha(b.splat >= 0 ? 1 - (b.age / b.life) * 0.4 : Math.min(1, left / f.fade));
    }
  }

  clear(): void {
    for (const b of this.pool) {
      b.life = 0;
      b.img.setVisible(false);
    }
  }
}

interface Pop {
  img: Phaser.GameObjects.Image;
  age: number;
  scale: number;
}

/** клякса «шлёпается» столько секунд, потом впечатывается в слой */
const POP_TIME = 0.11;

/**
 * Постоянный слой пятен на полу: одна текстура размером с карту. Пятна впечатываются в неё и все разом
 * медленно выцветают. Сколько бы ни набралось пятен, кадр рисует одну картинку — толпа в 150 зомби не тормозит.
 */
export class Stains {
  /** сколько пятен впечатано с последней очистки: для метрик */
  count = 0;
  private readonly scene: Phaser.Scene;
  private readonly depth: number;
  private readonly pops: Pop[] = [];
  private rt: Phaser.GameObjects.RenderTexture | null = null;
  private arena: Arena | null = null;
  private dirty = false;
  private fadeWait = 0;

  constructor(scene: Phaser.Scene, depth: number, pops: number) {
    this.scene = scene;
    this.depth = depth;
    for (let i = 0; i < pops; i++)
      this.pops.push({ img: scene.add.image(0, 0, 'px').setDepth(depth + 0.01).setVisible(false), age: 0, scale: 1 });
  }

  /** Слой под текущую карту: другая карта — слой пересоздаётся или очищается */
  ensure(arena: Arena): void {
    if (arena === this.arena) return;
    this.arena = arena;
    const w = Math.min(MAX_LAYER, arena.w * CELL);
    const h = Math.min(MAX_LAYER, arena.h * CELL);
    if (this.rt && this.rt.width === w && this.rt.height === h) {
      this.clear();
      return;
    }
    this.rt?.destroy();
    this.rt = this.scene.add.renderTexture(0, 0, w, h).setOrigin(0, 0).setDepth(this.depth);
    this.count = 0;
  }

  /** angle — рад */
  stamp(key: string, x: number, y: number, angle: number, scale: number, tint: number, alpha: number): void {
    if (!this.rt) return;
    this.rt.stamp(key, undefined, x, y, { rotation: angle, scale, tint, alpha });
    this.dirty = true;
    this.count++;
  }

  /** Пятно «шлёпается»: вырастает с отскоком и только потом впечатывается */
  pop(key: string, x: number, y: number, angle: number, scale: number, tint: number, alpha: number): void {
    const p = this.pops.find((q) => !q.img.visible);
    if (!p) {
      this.stamp(key, x, y, angle, scale, tint, alpha);
      return;
    }
    p.age = 0;
    p.scale = scale;
    p.img.setTexture(key).setPosition(x, y).setRotation(angle).setTint(tint).setAlpha(alpha).setScale(scale * 0.3).setVisible(true);
  }

  /** Каждый кадр: дошлёпать кляксы, раз в fadeEvery с стереть долю fadeStep со всего слоя */
  update(dt: number, fadeEvery: number, fadeStep: number): void {
    for (const p of this.pops) {
      if (!p.img.visible) continue;
      p.age += dt;
      const img = p.img;
      if (p.age >= POP_TIME) {
        img.setVisible(false);
        this.stamp(img.texture.key, img.x, img.y, img.rotation, p.scale, img.tintTopLeft, img.alpha);
      } else img.setScale(p.scale * (0.3 + 0.7 * Phaser.Math.Easing.Back.Out(p.age / POP_TIME)));
    }
    const rt = this.rt;
    if (!rt) return;
    this.fadeWait -= dt;
    if (this.fadeWait <= 0) {
      this.fadeWait = Math.max(0.5, fadeEvery);
      if (this.count > 0) {
        // ERASE: каждый пиксель слоя теряет долю fadeStep своей непрозрачности
        rt.stamp('px', undefined, 0, 0, {
          originX: 0,
          originY: 0,
          scaleX: rt.width / 2,
          scaleY: rt.height / 2,
          alpha: fadeStep,
          blendMode: Phaser.BlendModes.ERASE,
        });
        this.dirty = true;
      }
    }
    if (this.dirty) {
      rt.render();
      this.dirty = false;
    }
  }

  clear(): void {
    for (const p of this.pops) p.img.setVisible(false);
    this.count = 0;
    this.dirty = false;
    if (!this.rt) return;
    this.rt.clear();
    this.rt.render();
  }
}

interface Spark {
  img: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
}

export interface BurstOpts {
  color: number;
  /** направление разлёта, рад; без него — во все стороны */
  angle?: number;
  spread?: number;
  speed: [number, number];
  life: [number, number];
  size?: number;
}

/** Пул квадратных «пиксельных» частиц: без создания объектов в бою, старые перезаписываются по кругу */
export class Sparks {
  private readonly pool: Spark[] = [];
  private next = 0;

  constructor(scene: Phaser.Scene, cap: number, depth: number) {
    for (let i = 0; i < cap; i++) {
      const img = scene.add.image(0, 0, 'px').setDepth(depth).setVisible(false);
      this.pool.push({ img, vx: 0, vy: 0, life: 0, max: 1, size: 1 });
    }
  }

  burst(x: number, y: number, n: number, o: BurstOpts): void {
    const spread = o.angle === undefined ? Math.PI * 2 : (o.spread ?? 0.8);
    const base = o.angle ?? 0;
    for (let i = 0; i < n; i++) {
      const s = this.pool[this.next];
      this.next = (this.next + 1) % this.pool.length;
      const a = base + (Math.random() - 0.5) * spread;
      const v = o.speed[0] + Math.random() * (o.speed[1] - o.speed[0]);
      s.vx = Math.cos(a) * v;
      s.vy = Math.sin(a) * v;
      s.life = s.max = o.life[0] + Math.random() * (o.life[1] - o.life[0]);
      s.size = (o.size ?? 2) * (0.7 + Math.random() * 0.6);
      s.img.setPosition(x, y).setTint(o.color).setVisible(true);
    }
  }

  update(dt: number): void {
    const drag = Math.exp(-5 * dt);
    for (const s of this.pool) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.img.setVisible(false);
        continue;
      }
      s.vx *= drag;
      s.vy *= drag;
      s.img.x += s.vx * dt;
      s.img.y += s.vy * dt;
      // частица сжимается, а не тает: без полупрозрачных «серых» тонов
      s.img.setScale(s.size * 0.5 * (0.3 + (0.7 * s.life) / s.max));
    }
  }

  clear(): void {
    for (const s of this.pool) {
      s.life = 0;
      s.img.setVisible(false);
    }
  }
}
