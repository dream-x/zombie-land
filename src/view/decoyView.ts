import * as Phaser from 'phaser';
import { playSound } from '../core/audio';
import { COLOR } from '../core/config';
import T from '../data/tuning/decoy.json';
import type { World } from '../systems/world';
import { Sparks } from './fx';

const TAU = Math.PI * 2;
const POP = 0.32;

/** Коробка с будильником. Кольца идут в такт звуку, четыре сектора гаснут по таймеру. */
export class DecoyView {
  private readonly waves: Phaser.GameObjects.Graphics;
  private readonly box: Phaser.GameObjects.Graphics;
  private readonly glow: Phaser.GameObjects.Image;
  private readonly sparks: Sparks;
  private pop = 0;

  constructor(scene: Phaser.Scene) {
    this.waves = scene.add.graphics().setDepth(5.5);
    this.box = scene.add.graphics().setDepth(10.5);
    this.glow = scene.add.image(0, 0, 'halo-pink').setDepth(6).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
    this.sparks = new Sparks(scene, 42, 13);
    this.drawParcel();
    this.box.setVisible(false);
  }

  private drawParcel(): void {
    const g = this.box;
    g.fillStyle(COLOR.void).fillRect(-9, -6, 18, 14);
    g.fillStyle(0xc27232).fillRect(-8, -5, 16, 12);
    g.fillStyle(COLOR.yellow).fillRect(-8, -5, 16, 4).fillRect(-2, -4, 4, 11);
    g.fillStyle(COLOR.void).fillRect(-8, -2, 16, 1).fillRect(-6, 1, 3, 1);
    g.fillStyle(COLOR.paper).fillRect(3, 1, 4, 3);
    g.fillStyle(COLOR.void).fillCircle(0, -7, 6);
    g.fillStyle(COLOR.loot).fillRect(-7, -13, 5, 3).fillRect(2, -13, 5, 3);
    g.fillStyle(COLOR.paper).fillCircle(0, -7, 4);
    g.fillStyle(COLOR.void).fillRect(0, -10, 1, 4).fillRect(-2, -7, 3, 1);
  }

  reset(): void {
    this.pop = 0;
    this.waves.clear();
    this.box.setVisible(false);
    this.glow.setVisible(false);
    this.sparks.clear();
  }

  onEvents(w: World): void {
    for (const e of w.events) {
      if (e.type === 'decoyDrop' || e.type === 'decoyTick') {
        playSound('decoy', { pitch: e.type === 'decoyDrop' ? 0.85 : 1, volume: e.type === 'decoyDrop' ? 1 : 0.68 });
      } else if (e.type === 'decoyPop') {
        playSound('decoyPop');
        this.pop = POP;
        this.waves.setPosition(e.x, e.y);
        for (const color of [COLOR.loot, COLOR.yellow, COLOR.paper])
          this.sparks.burst(e.x, e.y, 13, { color, speed: [45, 205], life: [0.2, 0.55], size: 2 });
      }
    }
  }

  render(w: World, dt: number): void {
    this.sparks.update(dt);
    const g = this.waves.clear();
    const d = w.decoy;
    const active = !!d && d.left > 0;
    this.box.setVisible(active);
    this.glow.setVisible(active);
    if (active) {
      const elapsed = T.seconds - d.left;
      const beat = (elapsed / T.beat) % 1;
      const kick = (1 - beat) ** 3;
      this.box
        .setPosition(d.x, d.y)
        .setRotation(Math.sin(elapsed * 55) * kick * 0.21)
        .setScale(1 + kick * 0.16);
      this.glow
        .setPosition(d.x, d.y)
        .setScale(1.05 + kick * 0.5)
        .setAlpha(0.7);
      g.setPosition(d.x, d.y);
      for (let i = 0; i < 2; i++) {
        const wave = (beat + i) / 2;
        g.lineStyle(1.3, COLOR.loot, 0.82 * (1 - wave)).strokeCircle(0, 0, 17 + wave * T.pulseRadius);
      }
      g.lineStyle(2, COLOR.yellow, 0.94);
      for (let i = 0; i < Math.ceil(d.left); i++) {
        const a = (i / T.seconds) * TAU - TAU / 4;
        g.beginPath()
          .arc(0, 0, 16, a, a + TAU / T.seconds - 0.13)
          .strokePath();
      }
    } else if (this.pop > 0) {
      const k = this.pop / POP;
      g.lineStyle(1 + 3 * k, COLOR.paper, k).strokeCircle(0, 0, T.pulseRadius * (1 - k * k));
    }
    this.pop = Math.max(0, this.pop - dt);
  }
}
