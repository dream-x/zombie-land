import * as Phaser from 'phaser';
import { t } from '../core/i18n';

/** с: столько висит «ХРУСТЬ!» над игроком */
const LIFE = 0.75;
/** px: на сколько всплывает за жизнь */
const RISE = 12;

/**
 * Удар в спину помял груз: над рюкзаком всплывает красное «ХРУСТЬ!» — видно, что дело в спине, а не в здоровье.
 * Одна подпись на сцену: новый хруст перезапускает её. Только показывает.
 */
export class CargoPop {
  private readonly text: Phaser.GameObjects.Text;
  private life = 0;
  private x = 0;
  private y = 0;

  constructor(scene: Phaser.Scene) {
    this.text = scene.add
      .text(0, 0, t('cargo.crunch'), {
        fontFamily: '"Russo One", sans-serif',
        fontSize: '9px',
        color: '#e02b2b',
        stroke: '#f2e6c8',
        strokeThickness: 3,
      })
      .setOrigin(0.5)
      .setDepth(15)
      .setVisible(false);
  }

  /** Игрок в (x, y) с взглядом angle: подпись — над рюкзаком, за спиной */
  pop(x: number, y: number, angle: number): void {
    this.life = LIFE;
    this.x = x - Math.cos(angle) * 6;
    this.y = y - Math.sin(angle) * 6 - 10;
    this.text.setPosition(this.x, this.y).setAngle(-6).setAlpha(1).setVisible(true);
  }

  update(dt: number): void {
    if (this.life <= 0) return;
    this.life -= dt;
    const q = 1 - Math.max(0, this.life / LIFE);
    // хлопок в начале, гаснет в последней трети
    this.text
      .setY(this.y - RISE * (1 - (1 - q) * (1 - q)))
      .setScale(q < 0.12 ? 1.7 - (q / 0.12) * 0.7 : 1)
      .setAlpha(q > 0.66 ? (1 - q) / 0.34 : 1)
      .setVisible(this.life > 0);
  }

  reset(): void {
    this.life = 0;
    this.text.setVisible(false);
  }
}
