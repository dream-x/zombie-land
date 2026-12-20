import * as Phaser from 'phaser';
import { consumePressed, consumeWheel, isHeld, mouse, moveAxis, touch } from '../core/input';
import { settings } from '../core/settings';
import type { Input, WeaponId, World } from '../systems/world';
import { roundTextureIds } from '../view/textureIdFix';
import type { WorldView } from '../view/worldView';

// сенсорный прицел: дальность точки прицела от героя, угол и дальность доводки на цель
const TOUCH_AIM = 90;
const TOUCH_ASSIST = 0.3;
const TOUCH_RANGE = 280;

const WEAPONS: WeaponId[] = ['crowbar', 'shotgun', 'uzi'];
/** Камера опережает игрока в сторону прицела: доля расстояния до курсора и предел, px */
const LEAD = 0.2;
const LEAD_MAX = 34;
const SHAKE_PX = 5;
const SHAKE_ROT = 2 * (Math.PI / 180);

/** Общее для боевых сцен: прицел, ввод игрока и камера с опережением и тряской */
export class PlayerRig {
  readonly input: Input = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, fire: false, weapon: null };
  private readonly scene: Phaser.Scene;
  private readonly axis = { x: 0, y: 0 };
  private readonly aim = new Phaser.Math.Vector2();
  private camX = 0;
  private camY = 0;
  private flip = 1;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    // тряска поворачивает камеру: без этого куски карты города пропадают
    roundTextureIds(scene.game);
    // сенсорные кнопки видны только в игре, не в меню
    document.documentElement.dataset.play = '1';
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => delete document.documentElement.dataset.play);
  }

  resetCamera(x: number, y: number): void {
    this.camX = x;
    this.camY = y;
    this.aim.set(x + 60, y);
  }

  /** Прицел в координатах мира: мышь через камеру; до первого движения мыши — вправо от игрока */
  readAim(w: World): void {
    const p = w.player;
    const targets = w.bosses.length > 0 ? w.bosses : w.zombies.length > 0 ? w.zombies : w.crates;
    if (window.__GAME__.autoAim && targets.length > 0) {
      // только для скриптованного захвата кадров: целимся в ближайшего зомби, без них — в ближайший ящик
      let best: { x: number; y: number } = targets[0];
      for (const z of targets) if (Math.hypot(z.x - p.x, z.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y)) best = z;
      this.aim.set(best.x, best.y);
    } else if (touch.on) {
      this.touchAim(w);
    } else if (mouse.moved) {
      const rect = this.scene.game.canvas.getBoundingClientRect();
      const gx = ((mouse.x - rect.left) / rect.width) * this.scene.scale.width;
      const gy = ((mouse.y - rect.top) / rect.height) * this.scene.scale.height;
      this.scene.cameras.main.getWorldPoint(gx, gy, this.aim);
    } else this.aim.set(p.x + 60, p.y);
  }

  /**
   * Прицел пальцем: правый стик задаёт направление; рядом с ним есть цель — прицел доводится на неё
   * (стиком в зомби попасть трудно). Стик отпущен — герой смотрит, куда идёт.
   */
  private touchAim(w: World): void {
    const p = w.player;
    if (!touch.aiming && (touch.mx !== 0 || touch.my !== 0)) {
      const m = Math.hypot(touch.mx, touch.my);
      touch.ax = touch.mx / m;
      touch.ay = touch.my / m;
    }
    let tx = p.x + touch.ax * TOUCH_AIM;
    let ty = p.y + touch.ay * TOUCH_AIM;
    if (touch.aiming) {
      let best = TOUCH_ASSIST;
      const pick = (list: readonly { x: number; y: number }[]): void => {
        for (const z of list) {
          const dx = z.x - p.x;
          const dy = z.y - p.y;
          const d = Math.hypot(dx, dy);
          if (d < 8 || d > TOUCH_RANGE) continue;
          const off = Math.acos(Math.max(-1, Math.min(1, (dx * touch.ax + dy * touch.ay) / d)));
          // ближняя цель важнее дальней при том же отклонении
          const score = off + d / TOUCH_RANGE * 0.12;
          if (off < TOUCH_ASSIST && score < best) {
            best = score;
            tx = z.x;
            ty = z.y;
          }
        }
      };
      pick(w.zombies);
      pick(w.bosses);
    }
    this.aim.set(tx, ty);
  }

  /** Раз в фиксированный шаг, перед step() */
  readInput(w: World): Input {
    const inp = this.input;
    const p = w.player;
    moveAxis(this.axis);
    inp.moveX = this.axis.x;
    inp.moveY = this.axis.y;
    inp.aimX = this.aim.x;
    inp.aimY = this.aim.y;
    inp.fire = mouse.down || isHeld('fire') || (touch.on && touch.fire);
    inp.weapon = null;
    if (consumePressed('weapon1')) inp.weapon = 'crowbar';
    if (consumePressed('weapon2')) inp.weapon = 'shotgun';
    if (consumePressed('weapon3')) inp.weapon = 'uzi';
    const wheel = consumeWheel();
    if (wheel !== 0 && inp.weapon === null) inp.weapon = WEAPONS[(WEAPONS.indexOf(p.weapon) + wheel + 3) % 3];
    if (!p.alive) inp.weapon = null;
    return inp;
  }

  /** pinned — отладочные кадры: поворот тряски на пределе, знак меняется каждый кадр */
  updateCamera(w: World, v: WorldView, dt: number, pinned = false): void {
    const p = w.player;
    let lx = (this.aim.x - p.x) * LEAD;
    let ly = (this.aim.y - p.y) * LEAD;
    const len = Math.hypot(lx, ly);
    if (len > LEAD_MAX) {
      lx *= LEAD_MAX / len;
      ly *= LEAD_MAX / len;
    }
    const k = 1 - Math.exp(-9 * dt);
    this.camX += (p.x + lx - this.camX) * k;
    this.camY += (p.y + ly - this.camY) * k;
    // «Тряска камеры: выкл» — камера ровная: ни дрожи, ни поворота, ни толчка отдачи
    const on = settings().shake || pinned;
    const s = on ? v.trauma * v.trauma : 0;
    const kick = on ? 1 : 0;
    const cam = this.scene.cameras.main;
    cam.centerOn(
      this.camX + v.kickX * kick + (Math.random() * 2 - 1) * s * SHAKE_PX,
      this.camY + v.kickY * kick + (Math.random() * 2 - 1) * s * SHAKE_PX,
    );
    this.flip = -this.flip;
    cam.setRotation((pinned ? this.flip : Math.random() * 2 - 1) * s * SHAKE_ROT);
  }
}
