import * as Phaser from 'phaser';
import { COLOR } from '../core/config';
import type { World } from '../systems/world';
import { half } from './art';

const ADD = Phaser.BlendModes.ADD;

/** Пулы снарядов и предметов. Лишние спрайты скрываются при каждом кадре. */
export class ItemsView {
  private readonly scene: Phaser.Scene;
  private readonly bullets: Phaser.GameObjects.Image[] = [];
  private readonly spits: Phaser.GameObjects.Image[] = [];
  private readonly spitHalos: Phaser.GameObjects.Image[] = [];
  private readonly pickups: Phaser.GameObjects.Image[] = [];
  private readonly pickupHalos: Phaser.GameObjects.Image[] = [];

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  render(world: World): void {
    this.renderProjectiles(world);
    this.renderPickups(world);
  }

  private renderProjectiles(world: World): void {
    const bs = world.bullets;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      let img = this.bullets[i];
      if (!img)
        img = this.bullets[i] = this.scene.add.image(0, 0, 'px').setOrigin(1, 0.5).setTint(COLOR.paper).setDepth(13);
      // шотган — толстые короткие дробины, узи — тонкие длинные строчки
      if (b.from === 'shotgun') img.setScale(4.5, 1);
      else img.setScale(5, 0.5);
      img.setPosition(b.x, b.y).setRotation(Math.atan2(b.vy, b.vx)).setVisible(true);
    }
    for (let i = bs.length; i < this.bullets.length && this.bullets[i].visible; i++) this.bullets[i].setVisible(false);

    const ss = world.spits;
    for (let i = 0; i < ss.length; i++) {
      const s = ss[i];
      let img = this.spits[i];
      if (!img) {
        this.spitHalos[i] = this.scene.add.image(0, 0, 'halo-green').setBlendMode(ADD).setDepth(10);
        img = this.spits[i] = this.scene.add.image(0, 0, 'px').setTint(COLOR.zombie).setScale(2).setDepth(10);
      }
      const pulse = 1 + Math.sin(world.time * 30) * 0.15;
      img
        .setPosition(s.x, s.y)
        .setRotation(world.time * 12)
        .setVisible(true);
      this.spitHalos[i]
        .setPosition(s.x, s.y)
        .setScale(0.42 * pulse)
        .setVisible(true);
    }
    for (let i = ss.length; i < this.spits.length && this.spits[i].visible; i++) {
      this.spits[i].setVisible(false);
      this.spitHalos[i].setVisible(false);
    }
  }

  private renderPickups(world: World): void {
    const ps = world.pickups;
    for (let i = 0; i < ps.length; i++) {
      const pk = ps[i];
      let img = this.pickups[i];
      if (!img) {
        this.pickupHalos[i] = this.scene.add.image(0, 0, 'halo-pink').setBlendMode(ADD).setDepth(6);
        img = this.pickups[i] = half(this.scene.add.image(0, 0, 'p-medkit')).setDepth(7);
      }
      const key = `p-${pk.kind}`;
      if (img.texture.key !== key) img.setTexture(key);
      const appear = Math.min(1, pk.age / 0.15);
      const pulse = 1 + Math.sin(pk.age * 7) * 0.13;
      img
        .setPosition(pk.x, pk.y)
        .setScale(appear * pulse)
        .setVisible(true);
      this.pickupHalos[i]
        .setPosition(pk.x, pk.y)
        .setScale(0.7 * appear * (2 - pulse))
        .setVisible(true);
    }
    for (let i = ps.length; i < this.pickups.length && this.pickups[i].visible; i++) {
      this.pickups[i].setVisible(false);
      this.pickupHalos[i].setVisible(false);
    }
  }
}
