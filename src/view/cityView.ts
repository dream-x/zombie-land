import { addArt, half } from './art';
import * as Phaser from 'phaser';
import { CELL, COLOR } from '../core/config';
import type { CityPlan } from '../systems/cityGen';
import { drawCityDecor } from './cityDecor';
import { C, Px } from './sprites';

const ADD = Phaser.BlendModes.ADD;
/** сторона куска карты, px: карта рисуется один раз в несколько текстур, а не объектом на клетку */
const CHUNK = 512;
const YELLOW = '#ffd21f';

/** Пол и стены квартала: тёмная фиолетовая база, оттенок и рисунок — по виду квартала */
interface Look {
  floor: string;
  line: string;
  wall: string;
  top: string;
}
const STREET: Look = { floor: C.floor, line: C.floorDark, wall: C.wall, top: C.wallLight };
const LOOKS: Record<string, Look> = {
  blocks: { floor: '#2e1e40', line: '#241634', wall: '#43305f', top: '#5d4683' },
  market: { floor: '#361c34', line: '#2a1428', wall: '#51304e', top: '#74486a' },
  factory: { floor: '#221b3e', line: '#17122c', wall: '#342c5e', top: '#4b4180' },
  yard: { floor: '#2b1f3b', line: '#20152d', wall: '#3f2f55', top: '#574470' },
  ruins: { floor: '#271b35', line: '#1a1124', wall: '#3a2a4e', top: '#4f3d66' },
  park: { floor: '#1e2a27', line: '#17201e', wall: '#1b382b', top: '#25503a' },
};
const HALL: Look = { floor: '#22142c', line: '#180d20', wall: '#3a2040', top: '#e02b2b' };

/** дешёвый хеш клетки: рисунок плитки не зависит от порядка отрисовки */
function hash(x: number, y: number, k: number): number {
  let h = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function drawFloor(g: CanvasRenderingContext2D, kind: string, look: Look, cx: number, cy: number): void {
  const x = cx * CELL;
  const y = cy * CELL;
  g.fillStyle = look.floor;
  g.fillRect(x, y, CELL, CELL);
  g.fillStyle = look.line;
  switch (kind) {
    case 'blocks':
      // половицы
      for (let i = 3; i < CELL; i += 4) g.fillRect(x, y + i, CELL, 1);
      g.fillRect(x + ((cy * 5) % 11) + 2, y, 1, 4);
      g.fillRect(x + ((cy * 7 + 5) % 11) + 2, y + 8, 1, 4);
      break;
    case 'market':
      // шахматная плитка 8×8
      g.fillRect(x, y, 8, 8);
      g.fillRect(x + 8, y + 8, 8, 8);
      break;
    case 'factory':
      // плиты 2×2 клетки с жёлтыми метками в углах
      if (cx % 2 === 0) g.fillRect(x, y, 1, CELL);
      if (cy % 2 === 0) g.fillRect(x, y, CELL, 1);
      if (cx % 2 === 0 && cy % 2 === 0) {
        g.globalAlpha = 0.45;
        g.fillStyle = YELLOW;
        g.fillRect(x + 1, y + 1, 3, 1);
        g.fillRect(x + 1, y + 1, 1, 3);
        g.globalAlpha = 1;
      }
      break;
    case 'yard':
      // дворовые плиты: крестики на стыках и точка посередине
      for (const [dx, dy, w, h] of [
        [0, 0, 3, 1],
        [0, 0, 1, 3],
        [13, 0, 3, 1],
        [15, 0, 1, 3],
        [0, 15, 3, 1],
        [0, 13, 1, 3],
        [13, 15, 3, 1],
        [15, 13, 1, 3],
        [7, 7, 2, 2],
      ])
        g.fillRect(x + dx, y + dy, w, h);
      break;
    case 'ruins': {
      // щербатый пол: сколы и редкий щебень
      const n = 2 + Math.floor(hash(cx, cy, 1) * 4);
      for (let i = 0; i < n; i++)
        g.fillRect(
          x + Math.floor(hash(cx, cy, 10 + i) * 14),
          y + Math.floor(hash(cx, cy, 20 + i) * 14),
          2,
          1 + (i % 2),
        );
      if (hash(cx, cy, 2) < 0.3) {
        g.fillStyle = look.wall;
        g.fillRect(x + Math.floor(hash(cx, cy, 3) * 13), y + Math.floor(hash(cx, cy, 4) * 13), 2, 2);
      }
      break;
    }
    case 'park': {
      // трава: тёмные и чуть светлые пучки, без яркого зелёного
      for (let i = 0; i < 4; i++)
        g.fillRect(x + Math.floor(hash(cx, cy, 30 + i) * 15), y + Math.floor(hash(cx, cy, 40 + i) * 14), 1, 2);
      g.fillStyle = '#263a33';
      for (let i = 0; i < 2; i++)
        g.fillRect(x + Math.floor(hash(cx, cy, 50 + i) * 15), y + Math.floor(hash(cx, cy, 60 + i) * 14), 1, 2);
      break;
    }
    case 'hall':
      if (cx % 3 === 0) g.fillRect(x, y, 1, CELL);
      if (cy % 3 === 0) g.fillRect(x, y, CELL, 1);
      break;
    default:
      // улица: асфальт арены
      g.fillRect(x, y + 15, CELL, 1);
      g.fillRect(x + 15, y, 1, CELL);
      if ((cx * 7 + cy * 13) % 5 === 0) {
        g.fillRect(x + 3, y + 4, 2, 1);
        g.fillRect(x + 10, y + 9, 1, 1);
        g.fillRect(x + 11, y + 10, 1, 1);
        g.fillRect(x + 6, y + 12, 1, 1);
      }
  }
}

function drawWall(g: CanvasRenderingContext2D, kind: string, look: Look, cx: number, cy: number): void {
  const x = cx * CELL;
  const y = cy * CELL;
  if (kind === 'park') {
    // куст: тёмная крона на траве
    drawFloor(g, kind, look, cx, cy);
    g.fillStyle = C.K;
    g.fillRect(x + 1, y + 2, 14, 13);
    g.fillRect(x + 2, y + 1, 12, 15);
    g.fillStyle = look.wall;
    g.fillRect(x + 2, y + 2, 12, 12);
    g.fillStyle = look.top;
    g.fillRect(x + 3, y + 3, 4, 3);
    g.fillRect(x + 9, y + 6, 3, 2);
    g.fillRect(x + 5, y + 10, 3, 2);
    return;
  }
  g.fillStyle = look.wall;
  g.fillRect(x, y, CELL, CELL);
  g.fillStyle = look.top;
  g.fillRect(x, y, CELL, 2);
  g.fillStyle = C.K;
  g.fillRect(x, y + 14, CELL, 2);
  g.fillStyle = look.floor;
  if (kind === 'factory') {
    // листовой металл с заклёпками
    g.fillRect(x, y + 8, CELL, 1);
    for (const [dx, dy] of [
      [2, 4],
      [13, 4],
      [2, 11],
      [13, 11],
    ])
      g.fillRect(x + dx, y + dy, 1, 1);
  } else if (kind === 'market') {
    // прилавок: доски вдоль
    g.fillRect(x, y + 5, CELL, 1);
    g.fillRect(x, y + 9, CELL, 1);
    g.fillRect(x + 7, y + 2, 1, 3);
  } else {
    // кирпич
    g.fillRect(x, y + 7, CELL, 1);
    g.fillRect(x + 7, y + 2, 1, 5);
    g.fillRect(x + 3, y + 8, 1, 6);
    g.fillRect(x + 11, y + 8, 1, 6);
    if (kind === 'ruins' && hash(cx, cy, 5) < 0.55) {
      g.fillStyle = C.K;
      g.fillRect(x + Math.floor(hash(cx, cy, 6) * 11), y + 2 + Math.floor(hash(cx, cy, 7) * 9), 4, 3);
      g.fillRect(x + Math.floor(hash(cx, cy, 8) * 13), y, 3, 2);
    }
  }
}

function arrowSign(): Px {
  const p = new Px(18, 11);
  p.rect(1, 4, 10, 3, C.yellow);
  for (let i = 0; i < 6; i++) p.rect(11 + i, i, 1, 11 - i * 2, C.yellow);
  // перемычка трафарета
  p.rect(7, 4, 1, 3, null);
  return p;
}

function keyIcon(c: string): Px {
  const p = new Px(13, 7);
  p.ellipse(3, 3, 3, 3, c);
  p.rect(2, 2, 3, 3, null);
  p.rect(6, 3, 7, 1, c);
  p.rect(9, 4, 1, 2, c);
  p.rect(11, 4, 1, 3, c);
  return p;
}

function skullIcon(): Px {
  const p = new Px(9, 10);
  p.ellipse(4, 3.5, 4, 3.5, C.yellow);
  p.rect(2, 6, 5, 3, C.yellow);
  for (const [x, y] of [
    [2, 3],
    [2, 4],
    [6, 3],
    [6, 4],
    [4, 5],
    [3, 8],
    [5, 8],
  ])
    p.set(x, y, null);
  return p;
}

function keyItem(): Px {
  const p = new Px(20, 12);
  p.ellipse(5, 5, 4, 4, C.pink);
  p.rect(4, 4, 3, 3, null);
  p.rect(9, 4, 9, 2, C.pink);
  p.rect(13, 6, 2, 3, C.pink);
  p.rect(16, 6, 2, 2, C.pink);
  p.rect(2, 8, 6, 1, C.pinkDark);
  p.outline(C.K);
  return p;
}

/** половинка ключа: кольцо (a) или бородка (b), край рваный */
function keyHalf(side: 'a' | 'b'): Px {
  const p = new Px(20, 12);
  p.ellipse(5, 5, 4, 4, C.pink);
  p.rect(4, 4, 3, 3, null);
  p.rect(9, 4, 9, 2, C.pink);
  p.rect(13, 6, 2, 3, C.pink);
  p.rect(16, 6, 2, 2, C.pink);
  p.rect(2, 8, 6, 1, C.pinkDark);
  // разрыв зигзагом около x = 11
  for (let y = 0; y < 12; y++) {
    const cut = 11 + (y % 2);
    if (side === 'a') p.rect(cut, y, 20 - cut, 1, null);
    else p.rect(0, y, cut, 1, null);
  }
  p.outline(C.K);
  return p;
}

/** рюкзак носителя ключа: розовый, с жёлтым ключом — видно издали, кого догонять */
function carrierPack(): Px {
  const p = new Px(12, 12);
  p.rect(1, 1, 10, 10, C.pink);
  p.rect(2, 2, 8, 2, C.pinkDark);
  p.ellipse(4, 7, 1.6, 1.6, C.yellow);
  p.rect(5, 7, 5, 1, C.yellow);
  p.rect(8, 8, 1, 2, C.yellow);
  p.outline(C.K);
  return p;
}

/** молния: указатель к рубильникам */
function boltIcon(): Px {
  const p = new Px(7, 11);
  p.rect(3, 0, 3, 1, C.yellow);
  p.rect(2, 1, 3, 2, C.yellow);
  p.rect(1, 3, 3, 2, C.yellow);
  p.rect(1, 5, 5, 1, C.yellow);
  p.rect(3, 6, 2, 2, C.yellow);
  p.rect(2, 8, 2, 2, C.yellow);
  p.set(1, 10, C.yellow);
  return p;
}

function doorTile(): Px {
  const p = new Px(16, 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) p.set(x, y, (x + y) % 8 < 4 ? C.red : C.yellow);
  p.rect(0, 0, 16, 1, C.K);
  p.rect(0, 15, 16, 1, C.K);
  return p;
}

interface Sign {
  target: 'key' | 'boss';
  arrow: Phaser.GameObjects.Image;
  icon: Phaser.GameObjects.Image;
  x: number;
  y: number;
  parts?: { angle: number; d: number }[];
}

/** Что сцена знает о цели этого кадра */
export interface GoalView {
  hasKey: boolean;
  doorOpen: boolean;
  done: readonly boolean[];
  /** выпавший ключ носителя */
  drop: { x: number; y: number } | null;
  /** живой носитель: рюкзак и метка едут на нём */
  carrier: { x: number; y: number; angle: number } | null;
}

/** Вид города: карта, нарисованная один раз по кускам, указатели, ключ и дверь босса. Только читает план. */
export class CityView {
  private readonly scene: Phaser.Scene;
  private objs: Phaser.GameObjects.GameObject[] = [];
  private texKeys: string[] = [];
  private signs: Sign[] = [];
  private doorTiles: Phaser.GameObjects.Image[] = [];
  private doorGlow: Phaser.GameObjects.Rectangle[] = [];
  /** предметы цели на земле: ключ или половинки; у носителя — ключ, выпавший из него */
  private items: { img: Phaser.GameObjects.Image; halo: Phaser.GameObjects.Image }[] = [];
  private pack!: Phaser.GameObjects.Image;
  private packHalo!: Phaser.GameObjects.Image;
  private mark!: Phaser.GameObjects.Image;
  private doorHalo!: Phaser.GameObjects.Image;
  private plan: CityPlan | null = null;
  private builds = 0;
  private time = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    arrowSign().toTexture(scene, 'sign-arrow');
    keyIcon(C.yellow).toTexture(scene, 'sign-key');
    skullIcon().toTexture(scene, 'sign-boss');
    if (!addArt(scene, 'city-key')) keyItem().toTexture(scene, 'city-key');
    keyHalf('a').toTexture(scene, 'city-key-a');
    keyHalf('b').toTexture(scene, 'city-key-b');
    carrierPack().toTexture(scene, 'city-pack');
    keyIcon(C.pink).toTexture(scene, 'city-key-mark');
    boltIcon().toTexture(scene, 'sign-bolt');
    doorTile().toTexture(scene, 'city-door');
  }

  /** Вид квартала под точкой; null — улица или зал босса */
  districtAt(x: number, y: number): number {
    const p = this.plan;
    if (!p) return -1;
    const cx = x / CELL;
    const cy = y / CELL;
    for (let i = 0; i < p.districts.length; i++) {
      const r = p.districts[i].rect;
      if (cx >= r.cx && cy >= r.cy && cx < r.cx + r.w && cy < r.cy + r.h) return i;
    }
    return -1;
  }

  /** Рисует город заново. texts — надписи на полу по порядку (слухи), недостающие берутся из fallback. */
  build(plan: CityPlan, floorText: (key: string, index: number) => string, textSize: number): void {
    this.clear();
    this.plan = plan;
    const scene = this.scene;
    const { w, h, solid } = plan.arena;
    const big = document.createElement('canvas');
    big.width = w * CELL;
    big.height = h * CELL;
    const g = big.getContext('2d')!;

    // вид клетки: квартал, зал босса или улица
    const kinds = new Array<string>(w * h).fill('street');
    for (const d of plan.districts)
      for (let y = d.rect.cy; y < d.rect.cy + d.rect.h; y++)
        for (let x = d.rect.cx; x < d.rect.cx + d.rect.w; x++) kinds[y * w + x] = d.kind;
    const b = plan.bossArena;
    for (let y = b.cy - 1; y <= b.cy + b.h; y++) for (let x = b.cx - 1; x <= b.cx + b.w; x++) kinds[y * w + x] = 'hall';
    const door = new Set(plan.bossDoor.cells.map((c) => c.cy * w + c.cx));
    // под телами (ящики, автоматы, тела мест интереса) — пол: тело уберут, а стена на карте осталась бы
    for (const q of [...plan.crates, ...plan.barrels, ...plan.deals])
      door.add(Math.floor(q.y / CELL) * w + Math.floor(q.x / CELL));
    for (const p of plan.pois) for (const c of p.cells) door.add(c.cy * w + c.cx);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const kind = kinds[i];
        const look = kind === 'hall' ? HALL : (LOOKS[kind] ?? STREET);
        // под дверью — пол зала: открытая дверь остаётся проёмом
        if (solid[i] && !door.has(i)) drawWall(g, kind, look, x, y);
        else drawFloor(g, kind, look, x, y);
      }
    const lookOf = (kind: string): Look => (kind === 'hall' ? HALL : (LOOKS[kind] ?? STREET));
    drawCityDecor(g, plan, kinds, lookOf, door, (cx, cy) =>
      drawFloor(g, kinds[cy * w + cx], lookOf(kinds[cy * w + cx]), cx, cy),
    );

    // жёлтая трафаретная разметка и приглушённые надписи
    let texts = 0;
    for (const m of plan.markings) {
      if (m.type === 'hazard') {
        g.globalAlpha = 0.32;
        g.fillStyle = YELLOW;
        for (let y = m.cy * CELL; y < (m.cy + m.h) * CELL; y++)
          for (let x = m.cx * CELL; x < (m.cx + m.w) * CELL; x++) if ((x + y) % 8 < 4) g.fillRect(x, y, 1, 1);
      } else {
        g.save();
        g.globalAlpha = 0.3;
        g.fillStyle = YELLOW;
        g.font = `${m.size ?? textSize}px "Russo One", sans-serif`;
        g.textBaseline = 'top';
        g.translate(m.x * CELL, m.y * CELL);
        g.rotate(((m.angle ?? 0) * Math.PI) / 180);
        g.fillText(floorText(m.text, texts++), 0, 0);
        g.restore();
      }
      g.globalAlpha = 1;
    }

    // карта — кусками по своей текстуре (Phaser их не отсекает: рисуются все); поворот камеры — см. textureIdFix
    const id = this.builds++;
    for (let oy = 0; oy < big.height; oy += CHUNK)
      for (let ox = 0; ox < big.width; ox += CHUNK) {
        const cw = Math.min(CHUNK, big.width - ox);
        const ch = Math.min(CHUNK, big.height - oy);
        const key = `city-map-${id}-${ox}-${oy}`;
        const tex = scene.textures.createCanvas(key, cw, ch)!;
        tex.getContext().drawImage(big, ox, oy, cw, ch, 0, 0, cw, ch);
        tex.refresh();
        this.texKeys.push(key);
        this.objs.push(scene.add.image(ox, oy, key).setOrigin(0).setDepth(0));
      }

    for (const s of plan.signs) {
      const arrow = scene.add.image(s.x, s.y, 'sign-arrow').setRotation(s.angle).setAlpha(0.8).setDepth(1);
      // значок цели — за хвостом стрелки, не повёрнут
      const icon = scene.add
        .image(
          s.x - Math.cos(s.angle) * 15,
          s.y - Math.sin(s.angle) * 15,
          s.target === 'boss' ? 'sign-boss' : plan.goal === 'switches' ? 'sign-bolt' : 'sign-key',
        )
        .setAlpha(0.8)
        .setDepth(1);
      this.signs.push({ target: s.target, arrow, icon, x: s.x, y: s.y, parts: s.parts });
      this.objs.push(arrow, icon);
    }

    this.doorTiles = plan.bossDoor.cells.map((c) =>
      scene.add
        .image(c.cx * CELL, c.cy * CELL, 'city-door')
        .setOrigin(0)
        .setDepth(2),
    );
    this.doorGlow = plan.bossDoor.cells.map((c) =>
      scene.add
        .rectangle(c.cx * CELL, c.cy * CELL, CELL, CELL, COLOR.loot)
        .setOrigin(0)
        .setDepth(2)
        .setVisible(false),
    );
    this.doorHalo = scene.add
      .image(plan.bossDoor.x, plan.bossDoor.y, 'halo-pink')
      .setBlendMode(ADD)
      .setDepth(3)
      .setVisible(false);
    // рубильники рисует вид мест интереса (это тела); здесь — ключ, половинки, рюкзак носителя
    const items = plan.goal === 'halves' ? plan.parts : plan.goal === 'switches' ? [] : [plan.key];
    this.items = items.map((q, i) => ({
      halo: scene.add.image(q.x, q.y, 'halo-pink').setBlendMode(ADD).setDepth(6),
      img: half(
        scene.add.image(q.x, q.y, plan.goal === 'halves' ? (i ? 'city-key-b' : 'city-key-a') : 'city-key'),
      ).setDepth(7),
    }));
    this.packHalo = scene.add.image(0, 0, 'halo-pink').setBlendMode(ADD).setDepth(8).setVisible(false);
    this.pack = scene.add.image(0, 0, 'city-pack').setDepth(9.5).setVisible(false);
    this.mark = scene.add.image(0, 0, 'city-key-mark').setDepth(41).setVisible(false);
    this.objs.push(...this.doorTiles, ...this.doorGlow, this.doorHalo, this.packHalo, this.pack, this.mark);
    for (const it of this.items) this.objs.push(it.halo, it.img);
  }

  /** Каждый кадр: что показывать, зависит только от состояния похода */
  update(s: GoalView, dt: number): void {
    const plan = this.plan;
    if (!plan) return;
    this.time += dt;
    const pulse = 0.75 + 0.25 * Math.sin(this.time * Math.PI * 4);
    const want = s.hasKey ? 'boss' : 'key';
    for (const sign of this.signs) {
      const on = sign.target === want;
      sign.arrow.setVisible(on);
      sign.icon.setVisible(on);
      if (!on || !sign.parts) continue;
      // несколько частей: стрелка — к ближайшей несобранной
      let best = -1;
      sign.parts.forEach((q, i) => {
        if (!s.done[i] && q.d >= 0 && (best < 0 || q.d < sign.parts![best].d)) best = i;
      });
      if (best < 0) continue;
      const a = sign.parts[best].angle;
      sign.arrow.setRotation(a);
      sign.icon.setPosition(sign.x - Math.cos(a) * 15, sign.y - Math.sin(a) * 15);
    }
    const bob = 1 + 0.12 * Math.sin(this.time * Math.PI * 3);
    this.items.forEach((it, i) => {
      // ключ носителя лежит там, где он упал; пока носитель жив — ключа на земле нет
      const at =
        plan.goal === 'carrier' ? s.drop : plan.goal === 'halves' ? (s.done[i] ? null : plan.parts[i]) : plan.key;
      const show = !s.hasKey && !!at;
      it.img.setVisible(show).setScale(bob);
      it.halo
        .setVisible(show)
        .setScale(1.3 + 0.3 * pulse)
        .setAlpha(0.9 * pulse);
      if (at) {
        it.img.setPosition(at.x, at.y);
        it.halo.setPosition(at.x, at.y);
      }
    });
    const c = s.carrier;
    this.pack.setVisible(!!c);
    this.packHalo.setVisible(!!c);
    this.mark.setVisible(!!c);
    if (c) {
      const x = c.x - Math.cos(c.angle) * 5;
      const y = c.y - Math.sin(c.angle) * 5;
      this.pack.setPosition(x, y).setRotation(c.angle);
      this.packHalo
        .setPosition(x, y)
        .setScale(1.4 + 0.3 * pulse)
        .setAlpha(0.8 * pulse);
      this.mark.setPosition(c.x, c.y - 16 - 2 * Math.sin(this.time * 6)).setScale(1.2);
    }
    for (const d of this.doorTiles) d.setVisible(!s.doorOpen);
    for (const d of this.doorGlow) d.setVisible(s.doorOpen).setAlpha(0.35 + 0.35 * pulse);
    this.doorHalo
      .setVisible(s.doorOpen)
      .setScale(2 + 0.3 * pulse)
      .setAlpha(0.7 * pulse);
  }

  private clear(): void {
    for (const o of this.objs) o.destroy();
    for (const k of this.texKeys) this.scene.textures.remove(k);
    this.objs = [];
    this.texKeys = [];
    this.signs = [];
    this.items = [];
    this.doorTiles = [];
    this.doorGlow = [];
    this.plan = null;
  }

  destroy(): void {
    this.clear();
  }
}
