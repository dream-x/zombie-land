import * as Phaser from 'phaser';
import { playSound } from '../core/audio';
import { COLOR } from '../core/config';
import type { Puddle, World } from '../systems/world';
import { Sparks } from './fx';
import type { WorldView } from './worldView';

const RINGS = 6;
/** с, за которые волна лопнувшего толстяка доходит до края */
const RING_LIFE = 0.3;
const SLIME = 0x7dff3a;

/**
 * Слизь в мире: лужи (дождь, лопнувший толстяк), волна лопнувшего толстяка и сбитые монтировкой плевки.
 * Только читает World и его события; тряску и хит-стоп берёт у WorldView.
 */
export class SlimeView {
  private readonly scene: Phaser.Scene;
  private readonly view: WorldView;
  private readonly sparks: Sparks;
  private readonly puddles = new Map<Puddle, Phaser.GameObjects.Image>();
  private readonly rings: { g: Phaser.GameObjects.Graphics; x: number; y: number; r: number; life: number }[] = [];
  private time = 0;

  constructor(scene: Phaser.Scene, view: WorldView) {
    this.scene = scene;
    this.view = view;
    this.sparks = new Sparks(scene, 160, 13);
    for (let i = 0; i < RINGS; i++) this.rings.push({ g: scene.add.graphics().setDepth(5), x: 0, y: 0, r: 0, life: 0 });
    if (!scene.textures.exists('slime-puddle')) {
      const tex = scene.textures.createCanvas('slime-puddle', 64, 64)!;
      const g = tex.getContext();
      const grad = g.createRadialGradient(32, 32, 4, 32, 32, 31);
      grad.addColorStop(0, 'rgba(73,196,31,0.75)');
      grad.addColorStop(0.75, 'rgba(35,122,18,0.7)');
      grad.addColorStop(0.9, 'rgba(125,255,58,0.85)');
      grad.addColorStop(1, 'rgba(125,255,58,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      tex.refresh();
    }
  }

  /** Вызывать после каждого step(): события живут один шаг */
  onEvents(world: World): void {
    for (const e of world.events) {
      if (e.type === 'spitParried') {
        // сухой «дзынь» по металлу и искры от лома: отбил
        playSound('bossClang', { pitch: 1.9, volume: 0.55 });
        this.view.hitStop = Math.max(this.view.hitStop, 0.04);
        this.view.trauma = Math.min(1, this.view.trauma + 0.2);
        this.sparks.burst(e.x, e.y, 10, {
          color: COLOR.paper,
          angle: e.angle,
          spread: 1.8,
          speed: [60, 200],
          life: [0.1, 0.25],
        });
        this.sparks.burst(e.x, e.y, 8, { color: SLIME, speed: [30, 120], life: [0.15, 0.35], size: 1.8 });
      } else if (e.type === 'slimeBurst') {
        playSound('explosion', { pitch: 0.55, volume: 0.6 });
        playSound('spit', { pitch: 0.6 });
        this.view.trauma = Math.min(1, this.view.trauma + 0.3);
        const ring = this.rings.find((r) => r.life <= 0) ?? this.rings[0];
        ring.x = e.x;
        ring.y = e.y;
        ring.r = e.radius;
        ring.life = RING_LIFE;
        this.sparks.burst(e.x, e.y, 26, { color: SLIME, speed: [60, 240], life: [0.2, 0.5], size: 2.6 });
      }
    }
  }

  render(world: World, dt: number): void {
    this.time += dt;
    // лужи: по картинке на лужу, размер — по радиусу зоны (растёт и сохнет в симуляции)
    for (const q of world.puddles) {
      let img = this.puddles.get(q);
      if (!img) {
        img = this.scene.add.image(q.zone.x, q.zone.y, 'slime-puddle').setDepth(1.5);
        this.puddles.set(q, img);
      }
      img
        .setScale((q.zone.r * 2.2) / 64, (q.zone.r * 1.7) / 64)
        .setAlpha(0.85 + 0.15 * Math.sin(this.time * 3 + q.zone.x));
    }
    for (const [q, img] of this.puddles)
      if (!world.puddles.includes(q)) {
        img.destroy();
        this.puddles.delete(q);
      }
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life = Math.max(0, r.life - dt);
      const k = 1 - r.life / RING_LIFE;
      r.g.clear();
      if (r.life <= 0) continue;
      r.g.lineStyle(3 * (1 - k) + 1, SLIME, 1 - k).strokeCircle(r.x, r.y, 6 + (r.r - 6) * Math.sqrt(k));
    }
    this.sparks.update(dt);
  }

  /** Новый мир: лужи и волны прошлого не переезжают */
  reset(): void {
    for (const img of this.puddles.values()) img.destroy();
    this.puddles.clear();
    for (const r of this.rings) {
      r.life = 0;
      r.g.clear();
    }
    this.sparks.clear();
  }
}
