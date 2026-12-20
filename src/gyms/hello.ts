import * as Phaser from 'phaser';
import { CELL, COLOR, STEP, VIEW_H, VIEW_W, ZOOM } from '../core/config';
import { moveAxis } from '../core/input';
import { logEvent } from '../core/metrics';
import { t } from '../core/i18n';

const SPEED = 90;

export class HelloScene extends Phaser.Scene {
  private px = VIEW_W / 2;
  private py = VIEW_H / 2;
  private acc = 0;
  private axis = { x: 0, y: 0 };
  private player!: Phaser.GameObjects.Rectangle;

  constructor() {
    super('hello');
  }

  create(): void {
    this.cameras.main.setZoom(ZOOM).centerOn(VIEW_W / 2, VIEW_H / 2);
    const w = 20 * CELL;
    const h = 11 * CELL;
    this.add.rectangle(VIEW_W / 2, VIEW_H / 2, w, h, COLOR.floor);
    this.add.rectangle(VIEW_W / 2, VIEW_H / 2, w, h).setStrokeStyle(2, COLOR.wall);
    this.player = this.add.rectangle(this.px, this.py, 10, 10, COLOR.paper);
    const plate = document.createElement('div');
    plate.className = 'plate';
    plate.style.cssText = 'left:16px;top:16px';
    plate.textContent = `${t('hello.title')} · ${t('hello.hint')}`;
    document.getElementById('ui')!.append(plate);
    window.__GAME__.ready = true;
  }

  update(_time: number, deltaMs: number): void {
    this.acc += Math.min(deltaMs / 1000, 0.25);
    while (this.acc >= STEP) {
      this.step(STEP);
      this.acc -= STEP;
    }
    this.player.setPosition(Math.round(this.px), Math.round(this.py));
  }

  private step(dt: number): void {
    moveAxis(this.axis);
    if (this.axis.x !== 0 || this.axis.y !== 0) {
      this.px = Phaser.Math.Clamp(this.px + this.axis.x * SPEED * dt, 45, VIEW_W - 45);
      this.py = Phaser.Math.Clamp(this.py + this.axis.y * SPEED * dt, 30, VIEW_H - 30);
      if (!window.__metrics.completed) {
        window.__metrics.completed = true;
        logEvent('moved');
      }
    }
  }
}
