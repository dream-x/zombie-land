import * as Phaser from 'phaser';
import { playSound } from '../core/audio';
import { COLOR } from '../core/config';
import { t } from '../core/i18n';
import feel from '../data/tuning/feel.json';
import type { CrateOutcome, SimEvent, World } from '../systems/world';
import { half } from './art';
import type { Sparks } from './fx';

const ADD = Phaser.BlendModes.ADD;
const MAX_DEBRIS = 40;
const LABELS = 6;
const BLASTS = 4;
/** подпись исхода: подарок — бумага, джекпот — жёлтый, подлянка — красный */
const LABEL_COLOR: Record<CrateOutcome, string> = {
  medkit: '#f2e6c8',
  shells: '#f2e6c8',
  uziAmmo: '#f2e6c8',
  jackpot: '#ffd21f',
  grenade: '#e02b2b',
  clown: '#e02b2b',
};

interface Label {
  text: Phaser.GameObjects.Text;
  life: number;
  y: number;
}

type CrateEvent = Extract<SimEvent, { type: 'crateHit' | 'crateOpened' | 'grenadeTick' | 'explosion' }>;

/** Ящики, гранаты и их эффекты. Искры используют общий пул сцены. */
export class CrateView {
  private readonly scene: Phaser.Scene;
  private readonly sparks: Sparks;
  private readonly crates: Phaser.GameObjects.Image[] = [];
  /** id ящика → когда кончится рывок от удара и куда он направлен */
  private readonly crateShake = new Map<number, { until: number; angle: number }>();
  private readonly debris: Phaser.GameObjects.Image[] = [];
  private debrisNext = 0;
  private readonly labels: Label[] = [];
  private labelNext = 0;
  private readonly grenades: Phaser.GameObjects.Image[] = [];
  private readonly blastRing: Phaser.GameObjects.Graphics;
  private readonly blasts: { img: Phaser.GameObjects.Image; life: number; scale: number }[] = [];

  constructor(scene: Phaser.Scene, sparks: Sparks) {
    this.scene = scene;
    this.sparks = sparks;
    for (let i = 0; i < LABELS; i++) {
      const text = scene.add
        .text(0, 0, '', {
          fontFamily: '"Russo One", sans-serif',
          fontSize: '9px',
          color: '#f2e6c8',
          stroke: '#15101c',
          strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setDepth(15)
        .setVisible(false);
      this.labels.push({ text, life: 0, y: 0 });
    }
    for (let i = 0; i < BLASTS; i++) {
      const img = scene.add.image(0, 0, 'halo-paper').setBlendMode(ADD).setDepth(14).setVisible(false);
      this.blasts.push({ img, life: 0, scale: 1 });
    }
    this.blastRing = scene.add.graphics().setDepth(5);
  }

  reset(): void {
    for (const d of this.debris) d.setVisible(false);
    this.debrisNext = 0;
    for (const l of this.labels) {
      l.life = 0;
      l.text.setVisible(false);
    }
    for (const b of this.blasts) {
      b.life = 0;
      b.img.setVisible(false);
    }
    this.crateShake.clear();
    this.blastRing.clear();
    this.labelNext = 0;
  }

  onEvent(e: CrateEvent, time: number): void {
    switch (e.type) {
      case 'crateHit':
        playSound('crateHit');
        this.crateShake.set(e.id, { until: time + feel.crate.hitShake, angle: e.angle });
        this.sparks.burst(e.x, e.y, 4, {
          color: COLOR.wall,
          angle: e.angle,
          spread: 1.6,
          speed: [40, 130],
          life: [0.12, 0.28],
        });
        break;
      case 'crateOpened': {
        playSound('crateOpen');
        if (e.outcome === 'grenade') playSound('grenadeTick');
        this.crateShake.delete(e.id);
        this.sparks.burst(e.x, e.y, 16, { color: COLOR.wall, speed: [50, 200], life: [0.2, 0.45], size: 2.6 });
        this.sparks.burst(e.x, e.y, 8, { color: COLOR.paper, speed: [40, 160], life: [0.12, 0.3], size: 1.5 });
        this.addDebris(e.x, e.y);
        this.addLabel(e.x, e.y, t(`crate.${e.outcome}`), LABEL_COLOR[e.outcome]);
        break;
      }
      case 'grenadeTick':
        playSound('grenadeTick');
        break;
      case 'explosion': {
        playSound('explosion');
        const b = this.blasts.find((bl) => bl.life <= 0) ?? this.blasts[0];
        b.life = feel.crate.blastFlash;
        b.scale = (e.radius * 2.6) / 64;
        b.img.setPosition(e.x, e.y).setVisible(true);
        this.sparks.burst(e.x, e.y, 36, { color: COLOR.paper, speed: [80, 340], life: [0.2, 0.5], size: 3 });
        this.sparks.burst(e.x, e.y, 14, { color: COLOR.red, speed: [60, 240], life: [0.25, 0.55], size: 2.4 });
        break;
      }
    }
  }

  private addDebris(x: number, y: number): void {
    const i = this.debrisNext;
    this.debrisNext = (i + 1) % MAX_DEBRIS;
    let d = this.debris[i];
    if (!d) d = this.debris[i] = this.scene.add.image(0, 0, 'crate-debris').setDepth(2);
    d.setPosition(x, y)
      .setAngle(Math.floor(Math.random() * 4) * 90)
      .setVisible(true);
  }

  /** Плакатная подпись над местом события: всплывает и гаснет за feel.crate.labelSeconds */
  private addLabel(x: number, y: number, text: string, color: string): void {
    const l = this.labels[this.labelNext];
    this.labelNext = (this.labelNext + 1) % LABELS;
    l.life = feel.crate.labelSeconds;
    l.y = y - 10;
    l.text.setText(text).setColor(color).setPosition(x, l.y).setAngle(-4).setAlpha(1).setVisible(true);
  }

  render(world: World, dt: number): void {
    const cs = world.crates;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      let img = this.crates[i];
      if (!img) img = this.crates[i] = half(this.scene.add.image(0, 0, 'crate')).setDepth(3);
      // рывок от удара: ящик отскакивает по направлению удара и возвращается
      const sh = this.crateShake.get(c.id);
      const k = sh ? Math.max(0, (sh.until - world.time) / feel.crate.hitShake) : 0;
      const off = k * feel.crate.hitShakePx;
      img
        .setPosition(c.x + (sh ? Math.cos(sh.angle) * off : 0), c.y + (sh ? Math.sin(sh.angle) * off : 0))
        .setRotation(Math.sin(k * Math.PI * 3) * 0.12 * k)
        .setScale(1 + 0.12 * k)
        .setVisible(true);
    }
    for (let i = cs.length; i < this.crates.length && this.crates[i].visible; i++) this.crates[i].setVisible(false);

    // граната: мигает красным в такт тику, красное кольцо показывает радиус взрыва
    const gs = world.grenades;
    const T = world.tuning.crates;
    this.blastRing.clear();
    for (let i = 0; i < gs.length; i++) {
      const g = gs[i];
      let img = this.grenades[i];
      if (!img) img = this.grenades[i] = half(this.scene.add.image(0, 0, 'grenade')).setDepth(7);
      const phase = (g.fuse % T.tickInterval) / T.tickInterval;
      const lit = phase > 0.55;
      if (lit) img.setTint(COLOR.red).setTintMode(Phaser.TintModes.FILL);
      else img.clearTint();
      img
        .setPosition(g.x, g.y)
        .setScale(lit ? 1.5 : 1.15)
        .setVisible(true);
      this.blastRing.lineStyle(lit ? 2 : 1, COLOR.red, lit ? 0.9 : 0.45);
      this.blastRing.strokeCircle(g.x, g.y, T.blastRadius);
    }
    for (let i = gs.length; i < this.grenades.length && this.grenades[i].visible; i++)
      this.grenades[i].setVisible(false);

    for (const b of this.blasts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      const q = Math.max(0, b.life / feel.crate.blastFlash);
      b.img
        .setScale(b.scale * (1.15 - 0.35 * q))
        .setAlpha(q)
        .setVisible(b.life > 0);
    }
    for (const l of this.labels) {
      if (l.life <= 0) continue;
      l.life -= dt;
      const q = 1 - Math.max(0, l.life / feel.crate.labelSeconds);
      // быстрый выезд и «хлопок» в начале, гаснет только в последней четверти
      const pop = q < 0.15 ? 1.6 - (q / 0.15) * 0.6 : 1;
      l.text
        .setY(l.y - feel.crate.labelRise * (1 - (1 - q) * (1 - q)))
        .setScale(pop)
        .setAlpha(q > 0.75 ? (1 - q) / 0.25 : 1)
        .setVisible(l.life > 0);
    }
  }
}
