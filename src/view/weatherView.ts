import * as Phaser from 'phaser';
import { CELL } from '../core/config';
import type { CityPlan, WeatherKind } from '../systems/cityGen';
import type { World } from '../systems/world';

const ADD = Phaser.BlendModes.ADD;
type Img = Phaser.GameObjects.Image;
/** гирлянда ярмарки: цвета лампочек по кругу */
const BULBS = [0xff3ea5, 0xffd21f, 0x7dff3a, 0x6fd8ff];
/** сколько лампочек на город: дальше гирлянды редеют — кадр дороже не становится */
const MAX_BULBS = 520;

function canvasTex(
  scene: Phaser.Scene,
  key: string,
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D) => void,
): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h)!;
  draw(tex.getContext());
  tex.refresh();
}

/** Радиальная дымка: чисто в r0, к r1 — цвет rgba */
function haze(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  r0: number,
  r1: number,
  rgb: string,
  alpha: number,
): void {
  const grad = g.createRadialGradient(w / 2, h / 2, r0, w / 2, h / 2, r1);
  grad.addColorStop(0, `rgba(${rgb},0)`);
  grad.addColorStop(0.55, `rgba(${rgb},${alpha * 0.6})`);
  grad.addColorStop(1, `rgba(${rgb},${alpha})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
}

/**
 * Погода города: туман сужает обзор, комендантский час — красная окантовка и прожектор,
 * ярмарка — гирлянды, дождь — косые струи (лужи рисует SlimeView). Только читает план и мир.
 */
export class WeatherView {
  private readonly scene: Phaser.Scene;
  private objs: Phaser.GameObjects.GameObject[] = [];
  private kind: WeatherKind = 'clear';
  private overlay: Img | null = null;
  private drift: Phaser.GameObjects.TileSprite | null = null;
  private beam: Img | null = null;
  private bulbs: Img[] = [];
  private time = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    // мир на экране — 640×360 при ZOOM 2: накладки крупнее, чтобы поворот камеры при тряске не открыл края
    canvasTex(scene, 'wx-fog', 1000, 640, (g) => haze(g, 1000, 640, 70, 250, '168,156,196', 0.93));
    canvasTex(scene, 'wx-curfew', 1000, 640, (g) => haze(g, 1000, 640, 100, 360, '110,8,28', 0.7));
    canvasTex(scene, 'wx-clouds', 256, 256, (g) => {
      // мягкие клочья тумана, бесшовно по краям
      for (let i = 0; i < 26; i++) {
        const x = (i * 97) % 256;
        const y = (i * 61) % 256;
        const r = 26 + ((i * 37) % 40);
        for (const [ox, oy] of [
          [0, 0],
          [256, 0],
          [0, 256],
          [256, 256],
          [-256, 0],
          [0, -256],
          [-256, -256],
        ]) {
          const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          grad.addColorStop(0, 'rgba(200,190,225,0.35)');
          grad.addColorStop(1, 'rgba(200,190,225,0)');
          g.fillStyle = grad;
          g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
        }
      }
    });
    canvasTex(scene, 'wx-rain', 128, 128, (g) => {
      g.strokeStyle = 'rgba(190,200,255,0.55)';
      g.lineWidth = 1;
      for (let i = 0; i < 22; i++) {
        const x = (i * 53) % 128;
        const y = (i * 29) % 128;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x - 4, y + 11);
        g.stroke();
      }
    });
    canvasTex(scene, 'wx-beam', 256, 256, (g) => {
      const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      grad.addColorStop(0, 'rgba(255,240,210,0.9)');
      grad.addColorStop(1, 'rgba(255,240,210,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
    });
    canvasTex(scene, 'wx-bulb', 9, 9, (g) => {
      const grad = g.createRadialGradient(4.5, 4.5, 0, 4.5, 4.5, 4.5);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.35, 'rgba(255,255,255,0.9)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 9, 9);
    });
  }

  build(plan: CityPlan): void {
    this.clear();
    const scene = this.scene;
    this.kind = plan.weather;
    switch (plan.weather) {
      case 'fog':
        this.drift = scene.add.tileSprite(0, 0, 900, 560, 'wx-clouds').setDepth(48).setAlpha(0.6);
        this.overlay = scene.add.image(0, 0, 'wx-fog').setDepth(49);
        break;
      case 'curfew':
        this.overlay = scene.add.image(0, 0, 'wx-curfew').setDepth(49);
        this.beam = scene.add.image(0, 0, 'wx-beam').setBlendMode(ADD).setDepth(48).setScale(1.6, 1).setAlpha(0.2);
        break;
      case 'rain':
        this.drift = scene.add.tileSprite(0, 0, 900, 560, 'wx-rain').setDepth(48).setAlpha(0.7);
        break;
      case 'fair':
        this.bulbs = this.garlands(plan);
        break;
    }
    for (const o of [this.overlay, this.drift, this.beam, ...this.bulbs]) if (o) this.objs.push(o);
  }

  /** Гирлянды по краям улиц: вдоль верхней и нижней кромки кварталов, лампочка через клетку */
  private garlands(plan: CityPlan): Img[] {
    const { w, h, solid } = plan.arena;
    const spots: { x: number; y: number }[] = [];
    for (const d of plan.districts)
      for (const y of [d.rect.cy - 1, d.rect.cy + d.rect.h])
        for (let x = d.rect.cx; x < d.rect.cx + d.rect.w; x += 2)
          if (y > 0 && y < h - 1 && x > 0 && x < w - 1 && !solid[y * w + x])
            spots.push({ x: (x + 0.5) * CELL, y: (y + 0.5) * CELL + Math.sin(x) * 3 });
    const step = Math.max(1, Math.ceil(spots.length / MAX_BULBS));
    const out: Img[] = [];
    for (let i = 0; i < spots.length; i += step)
      out.push(
        this.scene.add
          .image(spots[i].x, spots[i].y, 'wx-bulb')
          .setTint(BULBS[out.length % BULBS.length])
          .setBlendMode(ADD)
          .setDepth(5),
      );
    return out;
  }

  update(world: World, dt: number): void {
    this.time += dt;
    const p = world.player;
    this.overlay?.setPosition(p.x, p.y);
    // комендантский час: окантовка медленно дышит, как сирена вдалеке
    if (this.kind === 'curfew') this.overlay?.setAlpha(0.8 + 0.2 * Math.sin(this.time * 2.4));
    if (this.drift) {
      this.drift.setPosition(p.x, p.y);
      // струи дождя бегут вниз наискось, туман тянется в сторону; узор привязан к миру, а не к экрану
      const fall = this.kind === 'rain';
      this.drift.tilePositionX = p.x - 450 + (fall ? this.time * 90 : this.time * 9);
      this.drift.tilePositionY = p.y - 280 - (fall ? this.time * 320 : 0);
    }
    if (this.beam) {
      const a = this.time * 0.6;
      this.beam.setPosition(p.x + Math.cos(a) * 220, p.y + Math.sin(a * 1.3) * 120);
    }
    if (this.bulbs.length) {
      const on = Math.floor(this.time * 2.5) % 2;
      this.bulbs.forEach((b, i) => b.setAlpha((i + on) % 2 ? 1 : 0.35));
    }
  }

  private clear(): void {
    for (const o of this.objs) o.destroy();
    this.objs = [];
    this.bulbs = [];
    this.overlay = this.beam = null;
    this.drift = null;
    this.kind = 'clear';
  }

  destroy(): void {
    this.clear();
  }
}
