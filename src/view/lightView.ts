import * as Phaser from 'phaser';
import { CELL, VIEW_H, VIEW_W } from '../core/config';
import { settings } from '../core/settings';
import lightData from '../data/tuning/light.json';
import type { CityPlan, WeatherKind } from '../systems/cityGen';
import { rayWall } from '../systems/collision';
import { inHall } from '../systems/cityRun';
import type { CityRun, CityStage } from '../systems/cityRun';
import type { BossZone, World } from '../systems/world';
import { addDarkness } from './arenaView';
import { C, Px } from './sprites';

/** Числа света и темноты; панель настройки правит этот же объект. */
export const light = lightData;

const ADD = Phaser.BlendModes.ADD;
/** px мира на тексель слоя темноты: слой мягкий, перерисовка и загрузка в видеокарту дешёвые */
const RES = 2;
/** запас слоя за краем кадра, px мира: поворот камеры при тряске не открывает края */
const PAD = 32;
/** над миром (спрайты до 15), под метками (40+), погодой (48–49) и вспышкой урона (60) */
const DEPTH = 30;
const LAYER_KEY = 'light-layer';
const CONE_KEY = 'light-cone';
/** тёплый белый свечения луча */
const BEAM_TINT = 0xffebc4;
/** источников света за кадр, кроме игрока и зомби */
const SPOTS = 256;
/** точек на телеграф-линию босса */
const LINE_STEPS = 12;
/** где у фонаря голова относительно основания, px */
const LAMP_HEAD = 16;
const LAMP_TINT = 0xffb860;
/** радиус текстуры halo-paper, px */
const HALO_R = 32;

/** Мягкое пятно: белое в центре, к краю прозрачное. Рисуется режимом destination-out — «вырезает» темноту */
function spotCanvas(): HTMLCanvasElement {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return c;
}

/** растушёвка луча: высота картинки — 2·tan(half)·SPREAD длины */
const SPREAD = 1.3;
const coneSpread = (halfDeg: number): number => Math.tan(Math.max(1, halfDeg) * (Math.PI / 180)) * SPREAD;

/** Луч фонарика: клин от игрока вправо (длина — ширина картинки), гаснет к концу и мягко по краям */
function drawCone(tex: Phaser.Textures.CanvasTexture, halfDeg: number): void {
  const w = tex.width;
  const h = tex.height;
  const half = Math.max(1, halfDeg) * (Math.PI / 180);
  const spread = coneSpread(halfDeg);
  const g = tex.getContext();
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const v = (((y + 0.5) / h) * 2 - 1) * spread;
      const d = Math.hypot(u, v);
      const a = Math.atan2(Math.abs(v), u);
      const edge = 1 - Phaser.Math.SmoothStep(a, half * 0.55, half * 1.25);
      const fall = Math.pow(Math.max(0, 1 - d), 0.9) * Phaser.Math.SmoothStep(d, 0, 0.12);
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(255 * edge * fall);
    }
  g.putImageData(img, 0, 0);
  tex.refresh();
  // для свечения луча: мягко, без ступенек пиксельного режима
  tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
}

/** Уличный фонарь: столб с плафоном, основание — низ картинки */
function lampSprite(): Px {
  const p = new Px(9, 21);
  const iron = '#2a2638';
  p.rect(1, 1, 7, 4, iron);
  p.rect(2, 2, 5, 2, '#ffd98a');
  p.rect(3, 4, 3, 1, '#fff2c0');
  p.rect(4, 5, 1, 13, iron);
  p.rect(5, 6, 1, 11, '#4a4460');
  p.rect(3, 18, 3, 2, iron);
  p.outline(C.K);
  return p;
}

/** дешёвый хеш клетки и сида: расстановка фонарей не зависит от порядка обхода */
function hash(x: number, y: number, k: number): number {
  let h = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/**
 * Фонари города: клетки улицы у стены (не в кварталах, не у зала, не на местах интереса и телах),
 * порядок — по хешу сида, не ближе lamps.apart клеток друг к другу. Проходимость не меняется: фонарь — картинка.
 */
export function streetLamps(plan: CityPlan): { x: number; y: number }[] {
  const L = light.lamps;
  const { w, h, solid } = plan.arena;
  const busy = new Uint8Array(w * h);
  const mark = (cx: number, cy: number, cw: number, ch: number, pad: number): void => {
    for (let y = Math.max(0, cy - pad); y < Math.min(h, cy + ch + pad); y++)
      for (let x = Math.max(0, cx - pad); x < Math.min(w, cx + cw + pad); x++) busy[y * w + x] = 1;
  };
  const at = (q: { x: number; y: number }, pad: number): void =>
    mark(Math.floor(q.x / CELL), Math.floor(q.y / CELL), 1, 1, pad);
  for (const d of plan.districts) mark(d.rect.cx, d.rect.cy, d.rect.w, d.rect.h, 0);
  const b = plan.bossArena;
  mark(b.cx, b.cy, b.w, b.h, 2);
  for (const p of plan.pois) mark(p.rect.cx, p.rect.cy, p.rect.w, p.rect.h, 1);
  for (const c of plan.bossDoor.cells) mark(c.cx, c.cy, 1, 1, 3);
  for (const q of [...plan.crates, ...plan.barrels, ...plan.deals, ...plan.signs, ...plan.pickups]) at(q, 1);
  at(plan.playerStart, 2);

  const cand: { cx: number; cy: number; side: number; k: number }[] = [];
  for (let cy = 1; cy < h - 1; cy++)
    for (let cx = 1; cx < w - 1; cx++) {
      const i = cy * w + cx;
      if (solid[i] || busy[i]) continue;
      // у какой стены стоит: сверху (0), слева (1), справа (2)
      const side = solid[i - w] ? 0 : solid[i - 1] ? 1 : solid[i + 1] ? 2 : -1;
      if (side >= 0) cand.push({ cx, cy, side, k: hash(cx, cy, plan.seed) });
    }
  cand.sort((p, q) => p.k - q.k);
  const picked: typeof cand = [];
  for (const c of cand) {
    if (picked.length >= L.max) break;
    if (picked.some((p) => Math.hypot(p.cx - c.cx, p.cy - c.cy) < L.apart)) continue;
    picked.push(c);
  }
  return picked.map((c) => ({
    x: c.side === 1 ? c.cx * CELL + 3 : c.side === 2 ? (c.cx + 1) * CELL - 3 : (c.cx + 0.5) * CELL,
    y: c.side === 0 ? c.cy * CELL + 6 : (c.cy + 0.5) * CELL + 6,
  }));
}

/** Темнота города: зал босса светлее, погода и тёмный квартал — множители */
export function cityAmbient(weather: WeatherKind, hall: boolean, darkQuarter: boolean): number {
  const base = hall ? light.ambient.hall : light.ambient.city;
  return base * light.weather[weather] * (darkQuarter ? light.darkQuarter : 1);
}

interface Lamp {
  x: number;
  y: number;
  phase: number;
  post: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Image;
}

/**
 * Темнота с фонариком: полупрозрачная заливка поверх мира, из которой вырезаны мягкие пятна света —
 * круг и луч игрока, вспышки выстрелов и взрывов, зомби, плевки, босс и его телеграфы, находки,
 * фонари улиц и то, что добавила сцена (spot). Слой — канвас в половину разрешения мира, растянутый
 * на кадр; рисуется каждый кадр заново. &light=0 или «Свет: выкл» в настройках — вместо слоя прежняя виньетка.
 */
export class LightView {
  private readonly scene: Phaser.Scene;
  private readonly img: Phaser.GameObjects.Image | null = null;
  private readonly tex: Phaser.Textures.CanvasTexture | null = null;
  private readonly g: CanvasRenderingContext2D | null = null;
  private vignette: Phaser.GameObjects.Image | null = null;
  private readonly blob = spotCanvas();
  private readonly cone: Phaser.Textures.CanvasTexture;
  private readonly beamGlow: Phaser.GameObjects.Image | null = null;
  private coneHalf: number;
  private readonly sx = new Float32Array(SPOTS);
  private readonly sy = new Float32Array(SPOTS);
  private readonly sr = new Float32Array(SPOTS);
  private readonly sa = new Float32Array(SPOTS);
  private n = 0;
  private lamps: Lamp[] = [];
  private ambient = -1;
  private time = 0;
  /** вспышка выстрела: сколько осталось, длина, радиус, сила */
  private readonly flash = { left: 0, max: 1, r: 0, a: 0 };
  private readonly blasts: { x: number; y: number; r: number; left: number }[] = [];
  private x0 = 0;
  private y0 = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.coneHalf = light.cone.halfAngle;
    this.cone = scene.textures.exists(CONE_KEY)
      ? (scene.textures.get(CONE_KEY) as Phaser.Textures.CanvasTexture)
      : scene.textures.createCanvas(CONE_KEY, 128, 64)!;
    drawCone(this.cone, this.coneHalf);
    lampSprite().toTexture(scene, 'street-lamp');
    if (new URLSearchParams(location.search).get('light') === '0') {
      this.vignette = addDarkness(scene);
      return;
    }
    const w = Math.ceil((VIEW_W + PAD * 2) / RES) + 1;
    const h = Math.ceil((VIEW_H + PAD * 2) / RES) + 1;
    if (scene.textures.exists(LAYER_KEY)) scene.textures.remove(LAYER_KEY);
    this.tex = scene.textures.createCanvas(LAYER_KEY, w, h)!;
    this.g = this.tex.getContext();
    // пиксельная игра выключает сглаживание канвасов: пятна растягиваются из 64 px — нужно мягко
    this.g.imageSmoothingEnabled = true;
    this.img = scene.add.image(0, 0, LAYER_KEY).setOrigin(0).setScale(RES).setDepth(DEPTH);
    // свет луча чуть подсвечивает пол и тех, кто в нём: на тёмной палитре одна темнота почти не видна
    this.beamGlow = scene.add.image(0, 0, CONE_KEY).setOrigin(0, 0.5).setBlendMode(ADD).setTint(BEAM_TINT);
    this.beamGlow.setDepth(DEPTH - 1);
  }

  /** Новый мир: без вспышек, темнота сразу нужной силы */
  reset(): void {
    this.flash.left = 0;
    this.blasts.length = 0;
    this.ambient = -1;
  }

  /** Фонари улиц города; пустой список — фонарей нет */
  setLamps(spots: { x: number; y: number }[]): void {
    for (const l of this.lamps) {
      l.post.destroy();
      l.glow.destroy();
    }
    this.lamps = spots.map((q, i) => ({
      x: q.x,
      y: q.y,
      phase: hash(Math.floor(q.x), Math.floor(q.y), i) * 9,
      post: this.scene.add.image(q.x, q.y, 'street-lamp').setOrigin(0.5, 1).setDepth(4),
      glow: this.scene.add
        .image(q.x, q.y - LAMP_HEAD, 'halo-paper')
        .setTint(LAMP_TINT)
        .setBlendMode(ADD)
        .setDepth(5),
    }));
  }

  /** Вызывать после каждого step(): выстрелы и взрывы дают вспышку света */
  onEvents(world: World): void {
    for (const e of world.events) {
      if (e.type === 'shot') {
        const F = light.flash[e.weapon];
        this.flash.left = this.flash.max = F.seconds;
        this.flash.r = F.radius;
        this.flash.a = F.strength;
      } else if (e.type === 'explosion' || e.type === 'bossMineBlast') {
        if (this.blasts.length < 8)
          this.blasts.push({ x: e.x, y: e.y, r: e.radius * light.blast.radiusMul, left: light.blast.seconds });
      }
    }
  }

  /** Свет от сцены на этот кадр: точка мира, радиус px, сила 0..1 */
  spot(x: number, y: number, r: number, a: number): void {
    if (this.n >= SPOTS) return;
    this.sx[this.n] = x;
    this.sy[this.n] = y;
    this.sr[this.n] = r;
    this.sa[this.n] = a;
    this.n++;
  }

  /** Раз в кадр, после камеры. ambient — сила темноты 0..1 (её плавно догоняет); lantern — игрок с фонарём */
  render(world: World, ambient: number, dt: number, lantern = false): void {
    this.time += dt;
    this.updateLamps();
    const p = world.player;
    // свет выключен в настройках: слой и луч прячутся, вместо них — виньетка; включили — всё на месте
    const on = settings().light && this.g !== null;
    this.img?.setVisible(on);
    if (!on) this.beamGlow?.setVisible(false);
    if (!on && !this.vignette) this.vignette = addDarkness(this.scene);
    this.vignette?.setVisible(!on);
    if (!on || !this.g || !this.tex || !this.img) {
      this.vignette?.setPosition(p.x, p.y);
      this.n = 0;
      return;
    }
    const target = Math.max(0, Math.min(0.95, ambient));
    this.ambient =
      this.ambient < 0 ? target : this.ambient + (target - this.ambient) * Math.min(1, dt * light.ambient.fadeRate);

    const cam = this.scene.cameras.main;
    const sx = cam.useBounds ? cam.clampX(cam.scrollX) : cam.scrollX;
    const sy = cam.useBounds ? cam.clampY(cam.scrollY) : cam.scrollY;
    // слой привязан к сетке текселей мира: при движении камеры пятна не дрожат
    this.x0 = Math.floor((sx + cam.width / 2 - VIEW_W / 2 - PAD) / RES) * RES;
    this.y0 = Math.floor((sy + cam.height / 2 - VIEW_H / 2 - PAD) / RES) * RES;
    const g = this.g;
    const W = this.tex.width;
    const H = this.tex.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'copy';
    g.fillStyle = `rgba(${light.color},${this.ambient})`;
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'destination-out';

    // игрок: круг, луч по прицелу, вспышка выстрела
    const P = light.player;
    const cos = Math.cos(p.angle);
    const sin = Math.sin(p.angle);
    if (p.alive) {
      this.hole(p.x, p.y, P.radius * (lantern ? P.lanternMul : 1), P.strength);
      this.beam(world, p.x, p.y, p.angle);
    } else {
      this.hole(p.x, p.y, P.deadRadius, P.strength);
      this.beamGlow!.setVisible(false);
    }
    if (this.flash.left > 0) {
      this.flash.left -= dt;
      const k = Math.max(0, this.flash.left / this.flash.max);
      const f = light.flash.forward;
      this.hole(p.x + cos * f, p.y + sin * f, this.flash.r * (0.7 + 0.3 * k), this.flash.a * k);
    }
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      b.left -= dt;
      if (b.left <= 0) this.blasts.splice(i, 1);
      else this.hole(b.x, b.y, b.r, light.blast.strength * (b.left / light.blast.seconds));
    }

    // силуэты врагов и всё, что летит в игрока
    // в толпе пятна складываются и съедают всю темноту — приглушаем их по числу зомби
    const Z = light.zombie;
    const za = Z.strength * Math.max(Z.crowdMin, Math.min(1, Z.crowdFrom / Math.max(1, world.zombies.length)));
    for (const z of world.zombies) this.hole(z.x, z.y, z.r * Z.radiusMul, za);
    const S = light.spit;
    for (const s of world.spits) this.hole(s.x, s.y, S.radius, S.strength);
    for (const s of world.bossShots) this.hole(s.x, s.y, S.radius, S.strength);
    const B = light.boss;
    for (const m of world.bossMines) this.hole(m.x, m.y, B.mineRadius, B.zoneStrength);
    for (const b of world.bosses) {
      this.hole(b.x, b.y, b.r * B.radiusMul, B.strength);
      if (b.zone && b.attack) this.zone(b.zone, B.zoneStrength);
    }
    const Gr = light.grenade;
    const blast = world.tuning.crates.blastRadius;
    for (const q of world.grenades) this.hole(q.x, q.y, blast * Gr.radiusMul, Gr.strength);
    const Pk = light.pickup;
    for (const q of world.pickups) this.hole(q.x, q.y, Pk.radius, Pk.strength);

    for (let i = 0; i < this.n; i++) this.hole(this.sx[i], this.sy[i], this.sr[i], this.sa[i]);
    this.n = 0;

    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    this.tex.refresh();
    this.img.setPosition(this.x0, this.y0);
  }

  /** Мерцание фонарей: лёгкая дрожь и редкое «моргание»; свет фонаря — в очередь пятен */
  private updateLamps(): void {
    const L = light.lamps;
    const t = this.time;
    for (const l of this.lamps) {
      let f = 1 - L.flickerDepth + L.flickerDepth * Math.sin(t * L.flickerSpeed + l.phase * 5);
      if (Math.sin(t * L.blinkRate + l.phase * 3) > L.blinkAt) f = L.blinkLevel;
      l.glow.setScale((L.glowRadius * f) / HALO_R).setAlpha(L.glowAlpha * f);
      this.spot(l.x, l.y - LAMP_HEAD * 0.6, L.radius * f, L.strength * f);
    }
  }

  private hole(x: number, y: number, r: number, a: number): void {
    if (a <= 0.01 || r <= 1) return;
    const lx = (x - this.x0) / RES;
    const ly = (y - this.y0) / RES;
    const lr = r / RES;
    if (lx + lr < 0 || ly + lr < 0 || lx - lr > this.tex!.width || ly - lr > this.tex!.height) return;
    this.g!.globalAlpha = Math.min(1, a);
    this.g!.drawImage(this.blob, lx - lr, ly - lr, lr * 2, lr * 2);
  }

  /** Луч фонарика: вырезан из темноты и чуть подсвечен сверху (beamGlow) */
  private beam(world: World, x: number, y: number, angle: number): void {
    const K = light.cone;
    if (K.halfAngle !== this.coneHalf) {
      this.coneHalf = K.halfAngle;
      drawCone(this.cone, K.halfAngle);
    }
    const g = this.g!;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    // луч упирается в стену: по трём лучам (ось и края) берём самый дальний, чтобы не дёргался у углов
    let reach = 0;
    for (const off of [-0.6, 0, 0.6]) {
      const a = angle + off * K.halfAngle * (Math.PI / 180);
      const f = rayWall(world.arena, x, y, x + Math.cos(a) * K.length, y + Math.sin(a) * K.length);
      reach = Math.max(reach, Math.min(1, f));
    }
    const len = Math.min(K.length, reach * K.length + CELL * 0.8);
    const spread = coneSpread(K.halfAngle) * len;
    g.globalAlpha = Math.min(1, K.strength);
    g.setTransform(cos / RES, sin / RES, -sin / RES, cos / RES, (x - this.x0) / RES, (y - this.y0) / RES);
    g.drawImage(this.cone.getCanvas(), 0, -spread, len, spread * 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.beamGlow!.setPosition(x, y)
      .setRotation(angle)
      .setDisplaySize(len, spread * 2)
      .setAlpha(K.glow)
      .setVisible(K.glow > 0);
  }

  /** Телеграф босса всегда читается: свет на всю зону удара */
  private zone(z: BossZone, a: number): void {
    switch (z.type) {
      case 'ring':
        this.hole(z.x, z.y, z.outer * 1.15, a);
        break;
      case 'cone':
        this.hole(z.x + Math.cos(z.angle) * z.range * 0.5, z.y + Math.sin(z.angle) * z.range * 0.5, z.range * 0.75, a);
        break;
      case 'line': {
        const n = Math.min(LINE_STEPS, Math.max(1, Math.ceil(z.length / Math.max(8, z.width))));
        for (let i = 0; i <= n; i++) {
          const d = (z.length * i) / n;
          this.hole(z.x + Math.cos(z.angle) * d, z.y + Math.sin(z.angle) * d, z.width * 1.4, a);
        }
        break;
      }
      case 'circles':
        for (const c of z.points) this.hole(c.x, c.y, z.r * 1.6, a);
        break;
    }
  }

  destroy(): void {
    this.setLamps([]);
  }
}

/** Свет города на кадр: цель, дверь зала, места интереса, автоматы; возвращает силу темноты */
export function cityLights(view: LightView, stage: CityStage, run: CityRun): number {
  const { plan, world } = stage;
  const p = world.player;
  const G = light.goal;
  if (!run.hasKey) {
    const g = run.goal;
    if (plan.goal === 'halves') plan.parts.forEach((q, i) => !g.done[i] && view.spot(q.x, q.y, G.radius, G.strength));
    else if (plan.goal === 'key') view.spot(plan.key.x, plan.key.y, G.radius, G.strength);
    else if (plan.goal === 'carrier' && g.drop) view.spot(g.drop.x, g.drop.y, G.radius, G.strength);
    else if (plan.goal === 'switches')
      for (const q of world.props) if (q.kind === 'switch' && !q.on) view.spot(q.x, q.y, G.radius, G.strength);
  }
  const D = light.door;
  view.spot(plan.bossDoor.x, plan.bossDoor.y, D.radius, run.doorOpen ? D.open : D.closed);
  const Q = light.poi;
  // тёмный квартал не подсвечиваем: там свет — только фонари, которые надо найти
  for (const s of stage.pois.list)
    if (s.poi.kind !== 'dark' && s.state !== 'done') view.spot(s.poi.x, s.poi.y, Q.radius, Q.strength);
  const De = light.deal;
  for (const o of stage.offers) if (o.id !== null && !o.taken) view.spot(o.x, o.y, De.radius, De.strength);
  return cityAmbient(run.weather, inHall(plan, p.x, p.y), stage.pois.dark);
}
