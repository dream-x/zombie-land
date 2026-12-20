import * as Phaser from 'phaser';
import { playSound } from '../core/audio';
import { COLOR, VIEW_H, VIEW_W, ZOOM } from '../core/config';
import { t } from '../core/i18n';
import feelData from '../data/tuning/feel.json';
import { isSolidAt } from '../systems/world';
import type { GunId, SimEvent, World, ZombieKind } from '../systems/world';
import { artPixels, half, hasArt } from './art';
import { CrateView } from './crateView';
import { ARC_FRAMES, ARC_R, Bits, Sparks, Stains, buildFxTextures } from './fx';
import { ItemsView } from './itemsView';
import { BLOT_VARIANTS } from './sprites';

/** Числа отклика на попадания; панель настройки правит этот же объект. */
export const feel = feelData;
const ADD = Phaser.BlendModes.ADD;
/** сколько клякс может одновременно «шлёпаться», прежде чем впечататься в слой пятен */
const POPS = 24;
const GHOSTS = 64;
const SHELLS = 40;
const GIBS = 140;
const DEG = Math.PI / 180;
/** Герой «с оружием у бедра» (tools/sprites-cut.py, лист hero-armed): точка вращения в текселях от левого верхнего угла —
 *  по длине это центр головы, по ширине — между головой и стволом, чтобы и тело, и ствол были близко к линии прицела */
export const HERO_CX = 20;
export const HERO_CY = 33;
const tips = new Map<string, { x: number; y: number }>();
/** конец ствола относительно точки вращения, в игровых пикселях */
export function heroTip(key: string): { x: number; y: number } {
  let tip = tips.get(key);
  if (tip) return tip;
  tip = { x: 20, y: 0 };
  const a = artPixels(key);
  if (a) {
    let maxX = 0;
    for (let i = 0; i < a.data.length; i++) if (a.data[i] && i % a.w > maxX) maxX = i % a.w;
    let sum = 0;
    let n = 0;
    for (let y = 0; y < a.h; y++)
      for (let x = maxX - 2; x <= maxX; x++)
        if (a.data[y * a.w + x]) {
          sum += y;
          n++;
        }
    tip = { x: (maxX - HERO_CX) * 0.5, y: (sum / Math.max(1, n) - HERO_CY) * 0.5 };
  }
  tips.set(key, tip);
  return tip;
}
const TAU = Math.PI * 2;
/** пыль из-под ног и из земли у вылезающего зомби */
const DUST = 0x8d86a3;
/** пыль у вылезающего зомби поднимается только рядом с игроком, px */
const RISE_DUST_DIST = 240;
/** цвета ошмётков — из палитры рисованных спрайтов */
const GIB_COLORS: Record<ZombieKind | 'boss' | 'player', number[]> = {
  shambler: [0x8ae545, 0x9a8462, 0x578e0e, 0xb02a2a],
  runner: [0x8ae545, 0x8c7552, 0x5e8f2e, 0xb02a2a],
  fatty: [0xa8ae80, 0x8c9266, 0x51db04, 0xb02a2a],
  spitter: [0x78eb01, 0xdffc5e, 0x8c9266, 0x76bd02],
  boss: [0x7dff3a, 0x49c41f, 0x8d86a3, 0x57407a],
  player: [0xe02b2b, 0x7a1d10, 0xf2e6c8, 0x5d6b33],
};
const BLOOD = 0x2c5514;
const BLOOD_PLAYER = 0x7a1d10;
/** Убитый зомби: белая вспышка, отлёт, падение с поворотом и затухание */
interface Ghost {
  img: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  age: number;
  active: boolean;
  /** клякса уже шлёпнулась под тело */
  splatted: boolean;
  rot0: number;
  turn: number;
  kind: ZombieKind;
}

/**
 * Рисует World каждый кадр из пулов спрайтов и отвечает на world.events (сок и звук).
 * Сцена читает trauma/kick (тряска камеры) и hitStop (пауза симуляции).
 */
export class WorldView {
  /** 0..1, тряска = trauma² */
  trauma = 0;
  kickX = 0;
  kickY = 0;
  /** секунды, на которые сцена должна остановить симуляцию */
  hitStop = 0;
  /** щелчок пустого ствола: сцена трясёт ячейку оружия в HUD */
  onDryFire: ((weapon: GunId | 'crowbar') => void) | null = null;

  private readonly scene: Phaser.Scene;
  private readonly sparks: Sparks;
  /** пыль под ногами: ниже тел, чтобы не ложилась на спину героя */
  private readonly dust: Sparks;
  private readonly zHalo: Phaser.GameObjects.Image[] = [];
  private readonly zBody: Phaser.GameObjects.Image[] = [];
  private readonly zKey: string[] = [];
  private readonly zFilled: boolean[] = [];
  private readonly flashUntil = new Map<number, number>();
  /** id зомби → время мира, когда view впервые его увидел: от него считается вылезание из земли */
  private readonly born = new Map<number, number>();
  private readonly items: ItemsView;
  private readonly stains: Stains;
  private readonly shells: Bits;
  private readonly gibs: Bits;
  private readonly ghosts: Ghost[] = [];
  private readonly crates: CrateView;
  private readonly playerHalo: Phaser.GameObjects.Image;
  private readonly player: Phaser.GameObjects.Image;
  private readonly weapon: Phaser.GameObjects.Image;
  private readonly muzzle: Phaser.GameObjects.Image;
  /** пиксельная звезда вспышки: два чередующихся кадра */
  private readonly star: Phaser.GameObjects.Image;
  /** светлая дуга монтировки: три кадра по ходу замаха */
  private readonly arc: Phaser.GameObjects.Image;
  private readonly hurt: Phaser.GameObjects.Rectangle;
  private readonly click: Phaser.GameObjects.Text;
  private muzzleTime = 0;
  private muzzleMax = 1;
  private muzzleScale = 0;
  private muzzleBig = false;
  private recoil = 0;
  private recoilMax = 1;
  /** поворот ствола от отдачи, рад: у узи — случайно в обе стороны */
  private tilt = 0;
  private punch = 0;
  private swipeAlpha = 0;
  private arcFrame = 0;
  private arcAngle = 0;
  private clickTime = 0;
  private playerDead = false;
  private deathT = 0;
  /** ходьба: прошлое положение, фаза шага, сила покачивания 0..1, путь до следующего облачка пыли */
  private lastX = NaN;
  private lastY = NaN;
  private gait = 0;
  private walkAmt = 0;
  private legs!: Phaser.GameObjects.Image;
  private moveAng = 0;
  private stepLeft = 0;
  private foot = 1;
  /** замедление времени, реальные секунды */
  private slowLeft = 0;
  private slowMax = 1;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    buildFxTextures(scene);
    this.sparks = new Sparks(scene, 500, 13);
    this.dust = new Sparks(scene, 80, 5);
    this.stains = new Stains(scene, 3, POPS);
    this.shells = new Bits(scene, SHELLS, 4);
    this.gibs = new Bits(scene, GIBS, 8.5);
    for (let i = 0; i < GHOSTS; i++) {
      const img = half(scene.add.image(0, 0, 'z-shambler'), 0.42)
        .setDepth(8.6)
        .setVisible(false);
      this.ghosts.push({ img, vx: 0, vy: 0, age: 0, active: false, splatted: false, rot0: 0, turn: 0, kind: 'shambler' });
    }
    this.items = new ItemsView(scene);
    this.crates = new CrateView(scene, this.sparks);
    this.playerHalo = scene.add.image(0, 0, 'halo-paper').setScale(1.1).setAlpha(0.14).setBlendMode(ADD).setDepth(10);
    this.weapon = half(scene.add.image(0, 0, 'w-crowbar')).setDepth(12.2);
    this.player = half(scene.add.image(0, 0, 'player'), 0.38).setDepth(12);
    this.legs = half(scene.add.image(0, 0, hasArt('legs-stand') ? 'legs-stand' : 'player')).setDepth(11.9).setVisible(false);
    this.muzzle = scene.add.image(0, 0, 'halo-paper').setBlendMode(ADD).setDepth(13).setVisible(false);
    this.star = scene.add.image(0, 0, 'muz-0').setOrigin(0.37, 0.5).setDepth(13.1).setVisible(false);
    this.arc = scene.add.image(0, 0, 'arc-0').setDepth(13).setVisible(false);
    this.hurt = scene.add
      .rectangle((VIEW_W * ZOOM) / 2, (VIEW_H * ZOOM) / 2, VIEW_W + 40, VIEW_H + 40, COLOR.red)
      .setScrollFactor(0)
      .setDepth(60)
      .setAlpha(0);
    this.click = scene.add
      .text(0, 0, t('gym.click'), { fontFamily: '"Russo One", sans-serif', fontSize: '6px', color: '#f2e6c8' })
      .setOrigin(0.5)
      .setDepth(14)
      .setVisible(false);
  }

  get decalCount(): number {
    return this.stains.count;
  }

  /**
   * Время кадра с замедлением после смерти игрока или босса. Сцена пропускает через это реальное dt кадра.
   * Пока идёт хит-стоп, замедление ждёт: заморозка и замедление идут друг за другом, а не съедают друг друга.
   */
  slow(dt: number): number {
    if (this.slowLeft <= 0 || this.hitStop > 0) return dt;
    this.slowLeft -= dt;
    const S = feel.slowMo;
    // держится на S.scale, в последней доле S.release плавно возвращается к 1
    const q = Math.min(1, Math.max(0, this.slowLeft / this.slowMax) / Math.max(0.01, S.release));
    return dt * (1 - (1 - S.scale) * q * q * (3 - 2 * q));
  }

  private slowMo(seconds: number): void {
    if (seconds <= 0) return;
    this.slowLeft = this.slowMax = seconds;
  }

  /** Новый мир: убрать всё, что копилось */
  reset(): void {
    this.stains.clear();
    this.shells.clear();
    this.gibs.clear();
    this.born.clear();
    for (const g of this.ghosts) {
      g.active = false;
      g.img.setVisible(false);
    }
    this.crates.reset();
    this.sparks.clear();
    this.dust.clear();
    this.flashUntil.clear();
    this.trauma = this.kickX = this.kickY = this.hitStop = 0;
    this.recoil = this.tilt = this.punch = this.swipeAlpha = this.muzzleTime = this.clickTime = 0;
    this.slowLeft = this.deathT = this.walkAmt = this.stepLeft = 0;
    this.lastX = this.lastY = NaN;
    this.arc.setVisible(false);
    this.star.setVisible(false);
    this.hurt.setAlpha(0);
    this.playerDead = false;
    this.player.clearTint();
  }

  /** Вызывать после каждого step(): события живут один шаг */
  onEvents(world: World): void {
    this.stains.ensure(world.arena);
    for (const e of world.events) this.onEvent(world, e);
  }

  private onEvent(world: World, e: SimEvent): void {
    const p = world.player;
    switch (e.type) {
      case 'swing':
        playSound('swing');
        break;
      case 'shot': {
        const heavy = e.weapon === 'shotgun';
        playSound(heavy ? 'shotgun' : 'uzi');
        if (heavy) playSound('pump');
        this.trauma = heavy ? Math.min(1, this.trauma + 0.7) : Math.min(0.34, this.trauma + 0.14);
        const R = feel.recoil;
        this.recoil = this.recoilMax = heavy ? R.shotgun : R.uzi;
        this.tilt = heavy ? -R.tiltShotgun : (Math.random() * 2 - 1) * R.tiltUzi;
        const kick = heavy ? 4 : 0.6;
        this.kickX -= Math.cos(e.angle) * kick;
        this.kickY -= Math.sin(e.angle) * kick;
        this.muzzleTime = this.muzzleMax = heavy ? feel.muzzle.shotgun : feel.muzzle.uzi;
        this.muzzleScale = heavy ? 0.75 : 0.26;
        this.muzzleBig = heavy;
        this.ejectShell(p.x, p.y, e.angle, e.weapon);
        const mx = p.x + Math.cos(e.angle) * 15;
        const my = p.y + Math.sin(e.angle) * 15;
        this.sparks.burst(mx, my, heavy ? 9 : 1, {
          color: COLOR.paper,
          angle: e.angle,
          spread: heavy ? 0.9 : 0.4,
          speed: heavy ? [60, 220] : [80, 160],
          life: [0.08, 0.22],
          size: heavy ? 2 : 1.5,
        });
        break;
      }
      case 'tired':
        this.onDryFire?.('crowbar');
        break;
      case 'empty':
        playSound('empty');
        this.clickTime = 0.35;
        this.onDryFire?.(e.weapon);
        break;
      case 'weaponSwitched':
        playSound('weaponSwitch');
        this.punch = 1;
        this.swipeAlpha = 0;
        break;
      case 'zombieHit': {
        const f = feel[e.by];
        this.flashUntil.set(e.id, world.time + f.flash);
        const crowbar = e.by === 'crowbar';
        playSound(crowbar ? 'crowbarHit' : 'zombieHit');
        this.hitStop = Math.max(this.hitStop, f.hitStop);
        this.trauma = Math.min(1, this.trauma + f.trauma);
        this.kickX += Math.cos(e.angle) * f.kick;
        this.kickY += Math.sin(e.angle) * f.kick;
        this.sparks.burst(e.x, e.y, crowbar ? 8 : 3, {
          color: COLOR.zombie,
          angle: e.angle,
          spread: crowbar ? 1.2 : 0.7,
          speed: crowbar ? [60, 190] : [40, 130],
          life: [0.12, 0.3],
        });
        break;
      }
      case 'zombieDied': {
        playSound('zombieDie');
        this.flashUntil.delete(e.id);
        const big = e.kind === 'fatty';
        this.trauma = Math.min(1, this.trauma + (big ? 0.35 : 0.1));
        this.sparks.burst(e.x, e.y, big ? 30 : 14, {
          color: COLOR.zombie,
          angle: e.angle,
          spread: 2.6,
          speed: [40, big ? 260 : 210],
          life: [0.2, 0.5],
          size: big ? 3 : 2.4,
        });
        this.hitStop = Math.max(this.hitStop, big ? feel.killStop.fatty : feel.killStop.normal);
        this.fling(world, e.kind, e.x, e.y, e.angle, feel[e.by].killFling);
        this.born.delete(e.id);
        const G = feel.gibs;
        const n = G.min + Math.floor(Math.random() * (G.max - G.min + 1));
        this.spawnGibs(e.x, e.y, Math.round(n * (big ? G.fattyMul : 1)), GIB_COLORS[e.kind], BLOOD, e.angle);
        break;
      }
      case 'bossDied':
        this.spawnGibs(e.x, e.y, e.mini ? feel.gibs.miniBoss : feel.gibs.boss, GIB_COLORS.boss, BLOOD);
        if (!e.mini) this.slowMo(feel.slowMo.boss);
        break;
      case 'zombieWindup':
        playSound('zombieWindup');
        break;
      case 'spit':
        playSound('spit');
        this.sparks.burst(e.x, e.y, 4, { color: COLOR.zombie, speed: [20, 70], life: [0.1, 0.25], size: 1.5 });
        break;
      case 'playerHurt': {
        playSound('playerHurt');
        this.hurt.setAlpha(0.38);
        this.trauma = Math.min(1, this.trauma + 0.55);
        const a = Math.atan2(p.y - e.y, p.x - e.x);
        this.kickX += Math.cos(a) * 3;
        this.kickY += Math.sin(a) * 3;
        this.sparks.burst(p.x, p.y, 6, {
          color: COLOR.paper,
          angle: a,
          spread: 1.4,
          speed: [40, 140],
          life: [0.15, 0.3],
        });
        break;
      }
      case 'playerDied':
        playSound('playerDie');
        this.trauma = 1;
        this.hurt.setAlpha(0.6);
        this.sparks.burst(p.x, p.y, 24, { color: COLOR.paper, speed: [30, 200], life: [0.3, 0.7], size: 2.5 });
        this.spawnGibs(p.x, p.y, feel.gibs.player, GIB_COLORS.player, BLOOD_PLAYER);
        this.slowMo(feel.slowMo.player);
        break;
      case 'pickup':
        playSound(e.kind === 'medkit' ? 'pickupMedkit' : 'pickupAmmo');
        this.sparks.burst(e.x, e.y, 12, { color: COLOR.loot, speed: [50, 170], life: [0.15, 0.35] });
        break;
      case 'drop':
        this.sparks.burst(e.x, e.y, 5, { color: COLOR.loot, speed: [30, 90], life: [0.15, 0.3], size: 1.5 });
        break;
      case 'bulletWall':
        this.sparks.burst(e.x, e.y, 2, { color: COLOR.paper, speed: [30, 90], life: [0.06, 0.16], size: 1.5 });
        break;
      case 'crateHit':
      case 'crateOpened':
      case 'grenadeTick':
      case 'explosion':
        this.crates.onEvent(e, world.time);
        if (e.type === 'crateOpened') {
          this.hitStop = Math.max(this.hitStop, feel.crate.openStop);
          this.trauma = Math.min(1, this.trauma + feel.crate.openTrauma);
        } else if (e.type === 'explosion') {
          this.hitStop = Math.max(this.hitStop, feel.crate.blastStop);
          this.trauma = Math.min(1, this.trauma + feel.crate.blastTrauma);
        }
        break;
    }
  }

  /** Убитый отлетает белым силуэтом, падает с поворотом и гаснет; клякса шлёпается под него */
  private fling(world: World, kind: ZombieKind, x: number, y: number, angle: number, speed: number): void {
    const g = this.ghosts.find((gh) => !gh.active);
    if (!g) {
      this.addDecal(x, y, kind);
      return;
    }
    const v = speed * Math.min(1, world.tuning.zombies[kind].knockbackMul + 0.2);
    g.kind = kind;
    g.vx = Math.cos(angle) * v;
    g.vy = Math.sin(angle) * v;
    g.age = 0;
    g.active = true;
    g.splatted = false;
    g.rot0 = angle + Math.PI;
    g.turn = (Math.random() < 0.5 ? -1 : 1) * feel.death.turn;
    g.img
      .setTexture(`z-${kind}`)
      .setPosition(x, y)
      .setRotation(g.rot0)
      .setScale(1.15)
      .setAlpha(1)
      .setTint(0xffffff)
      .setTintMode(Phaser.TintModes.FILL)
      .setVisible(true);
  }

  private addDecal(x: number, y: number, kind: ZombieKind): void {
    const scale = (kind === 'fatty' ? 1.9 : kind === 'runner' ? 0.85 : 1.1) * (0.9 + Math.random() * 0.3);
    const key = `blot-${Math.floor(Math.random() * BLOT_VARIANTS)}`;
    this.stains.pop(key, x, y, Math.random() * TAU, scale, 0xffffff, 0.75);
  }

  /** Ошмётки: кусочки разлетаются (больше — по направлению удара), отскакивают от стен и оставляют брызги */
  private spawnGibs(x: number, y: number, n: number, colors: number[], blood: number, angle?: number): void {
    const G = feel.gibs;
    for (let i = 0; i < n; i++) {
      const a = angle === undefined ? Math.random() * TAU : angle + (Math.random() - 0.5) * 3.2;
      this.gibs.throw(x, y, {
        key: `gib-${i % 3}`,
        tint: colors[i % colors.length],
        angle: a,
        speed: G.speedMin + Math.random() * (G.speedMax - G.speedMin),
        spin: (Math.random() * 2 - 1) * G.spin,
        life: G.lifeMin + Math.random() * (G.lifeMax - G.lifeMin),
        hop: G.hop * (0.5 + Math.random()),
        splat: blood,
      });
    }
  }

  /** Гильза вылетает вправо от ствола, чуть назад; крутится, подпрыгивает, лежит и гаснет */
  private ejectShell(x: number, y: number, aim: number, weapon: GunId): void {
    const S = feel.shells;
    // окно выброса — справа у ствола, за краем тела: иначе гильза ложится под спрайт героя
    const ox = Math.cos(aim) * 5 - Math.sin(aim) * 5;
    const oy = Math.sin(aim) * 5 + Math.cos(aim) * 5;
    this.shells.throw(x + ox, y + oy, {
      key: `shell-${weapon}`,
      tint: 0xffffff,
      angle: aim + Math.PI / 2 + 0.25 + (Math.random() - 0.5) * 0.6,
      speed: S.speedMin + Math.random() * (S.speedMax - S.speedMin),
      spin: (Math.random() < 0.5 ? -1 : 1) * S.spin * (0.6 + Math.random() * 0.4),
      life: S.lie,
      hop: S.hop * (0.7 + Math.random() * 0.6),
      splat: -1,
    });
  }

  /** Каждый кадр: читает состояние мира и двигает спрайты. dt — время кадра, с */
  render(world: World, dt: number): void {
    this.stains.ensure(world.arena);
    this.trauma = Math.max(0, this.trauma - dt * 2.6);
    const kd = Math.exp(-18 * dt);
    this.kickX *= kd;
    this.kickY *= kd;
    this.recoil *= Math.exp(-feel.recoil.back * dt);
    this.punch = Math.max(0, this.punch - dt * 8);
    if (this.hurt.alpha > 0) this.hurt.setAlpha(Math.max(0, this.hurt.alpha - dt * 2.4));

    this.renderZombies(world);
    this.items.render(world);
    this.crates.render(world, dt);
    this.renderGhosts(world, dt);
    this.renderPlayer(world, dt);
    this.sparks.update(dt);
    this.dust.update(dt);
    this.shells.update(dt, world.arena, feel.shells, this.stains);
    this.gibs.update(dt, world.arena, feel.gibs, this.stains);
    this.stains.update(dt, feel.decals.fadeEvery, feel.decals.fadeStep);
  }

  private renderZombies(world: World): void {
    const zs = world.zombies;
    const common = world.tuning.zombies.common;
    const Z = feel.zombie;
    const p = world.player;
    // в толпе ореолы складываются в белое пятно — приглушаем их по числу зомби
    const haloAlpha = Math.max(feel.crowdHalo.min, Math.min(1, feel.crowdHalo.from / Math.max(1, zs.length)));
    if (this.born.size > zs.length + 64) this.pruneBorn(world);
    for (let i = 0; i < zs.length; i++) {
      const z = zs[i];
      let body = this.zBody[i];
      if (!body) {
        this.zHalo[i] = this.scene.add.image(0, 0, 'halo-green').setBlendMode(ADD).setDepth(8);
        body = this.zBody[i] = half(this.scene.add.image(0, 0, 'z-shambler'), 0.42).setDepth(9);
        this.zKey[i] = 'z-shambler';
        this.zFilled[i] = false;
      }
      const halo = this.zHalo[i];
      const key = `z-${z.kind}`;
      if (this.zKey[i] !== key) {
        body.setTexture(key);
        this.zKey[i] = key;
      }
      // вылезает из земли: растёт и проявляется, рядом с игроком — облачко пыли
      let born = this.born.get(z.id);
      if (born === undefined || born > world.time) {
        born = world.time;
        this.born.set(z.id, born);
        if (Math.abs(z.x - p.x) + Math.abs(z.y - p.y) < RISE_DUST_DIST)
          this.dust.burst(z.x, z.y, 5, { color: DUST, speed: [15, 55], life: [0.2, 0.4], size: 2 });
      }
      const rise = Math.min(1, (world.time - born) / Math.max(0.01, Z.rise));
      const grow = rise < 1 ? 0.2 + 0.8 * Phaser.Math.Easing.Back.Out(rise) : 1;

      let scale = 1;
      // сжатие-растяжение: sx — вдоль взгляда, sy — поперёк; off — рывок вперёд, px
      let sx: number;
      let sy: number;
      let off = 0;
      let fill = world.time < (this.flashUntil.get(z.id) ?? 0);
      if (fill) scale = feel.hitScale;
      let haloScale = z.kind === 'fatty' ? 1.3 : 0.75;
      const phase = world.time * Z.gait + z.id * 1.7;
      let wobble = Math.sin(phase) * 0.1;
      if (z.state === 'windup') {
        // телеграф удара: зомби раздувается, сжимается пружиной и мигает белым все 0.25 с замаха
        const k = Math.min(1, z.stateTime / Math.max(0.01, common.windup));
        scale = 1 + 0.4 * k;
        sx = 1 - Z.windupSquash * k;
        sy = 1 + Z.windupSquash * k;
        haloScale *= 1 + 0.9 * k;
        fill = fill || Math.floor(z.stateTime / 0.05) % 2 === 0;
        wobble = 0;
      } else if (z.state === 'recover') {
        // рывок удара: тело выстреливает вперёд, вытягивается и возвращается
        const q = 1 - Math.min(1, z.stateTime / Math.max(0.01, Z.lungeTime));
        const e = q * q;
        sx = 1 + Z.lungeStretch * e;
        sy = 1 - Z.lungeStretch * 0.6 * e;
        off = Z.lungePx * e;
        wobble = 0;
      } else {
        // шаг: тело пружинит дважды за качок; толстяк трясётся сильнее
        const b = (z.kind === 'fatty' ? Z.fattyJiggle : Z.bob) * Math.sin(phase * 2);
        sx = 1 + b;
        sy = 1 - b;
      }
      if (fill !== this.zFilled[i]) {
        if (fill) body.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
        else body.clearTint();
        this.zFilled[i] = fill;
      }
      const s = scale * grow;
      body
        .setPosition(z.x + Math.cos(z.angle) * off, z.y + Math.sin(z.angle) * off)
        .setRotation(z.angle + wobble)
        .setScale(s * sx, s * sy)
        .setAlpha(rise)
        .setVisible(true);
      halo
        .setPosition(z.x, z.y)
        .setScale(haloScale * grow)
        .setAlpha(haloAlpha * rise)
        .setVisible(true);
    }
    for (let i = zs.length; i < this.zBody.length && this.zBody[i].visible; i++) {
      this.zBody[i].setVisible(false);
      this.zHalo[i].setVisible(false);
    }
  }

  /** Зомби, убранные из мира без смерти (зачистка, смена квартала): забыть их время появления */
  private pruneBorn(world: World): void {
    const live = new Set<number>();
    for (const z of world.zombies) live.add(z.id);
    for (const id of this.born.keys()) if (!live.has(id)) this.born.delete(id);
  }

  private renderGhosts(world: World, dt: number): void {
    const D = feel.death;
    const drag = Math.exp(-D.drag * dt);
    for (const g of this.ghosts) {
      if (!g.active) continue;
      g.age += dt;
      const img = g.img;
      const nx = img.x + g.vx * dt;
      const ny = img.y + g.vy * dt;
      const blocked = isSolidAt(world.arena, nx, ny);
      if (blocked) g.vx = g.vy = 0;
      else img.setPosition(nx, ny);
      g.vx *= drag;
      g.vy *= drag;
      if (!g.splatted && (blocked || g.age >= D.splatAt)) {
        g.splatted = true;
        this.addDecal(img.x, img.y, g.kind);
        this.sparks.burst(img.x, img.y, 6, { color: COLOR.zombie, speed: [20, 90], life: [0.15, 0.3] });
      }
      if (g.age >= D.time) {
        g.active = false;
        img.setVisible(false);
        continue;
      }
      // белая вспышка, потом настоящее тело валится набок, съёживается и гаснет
      if (g.age >= D.flash && img.tintMode === Phaser.TintModes.FILL) img.clearTint();
      const u = Math.min(1, Math.max(0, (g.age - D.flash) / Math.max(0.01, D.time - D.flash)));
      const e = 1 - (1 - u) * (1 - u);
      img
        .setRotation(g.rot0 + g.turn * e)
        .setScale(1.15 * (1 - D.shrink * e))
        .setAlpha(1 - u);
    }
  }

  /** Ходьба по пройденному пути: фаза шага для покачивания и облачко пыли из-под ноги на каждый шаг */
  /** ноги под корпусом: стоят по прицелу, на ходу шагают по направлению движения */
  private renderLegs(x: number, y: number, aim: number, show: boolean): void {
    if (!show || !hasArt('legs-stand')) {
      this.legs.setVisible(false);
      return;
    }
    const swing = Math.sin(this.gait);
    const stride = this.walkAmt > 0.3 && Math.abs(swing) > 0.3;
    const key = stride ? 'legs-stride' : 'legs-stand';
    if (this.legs.texture.key !== key) this.legs.setTexture(key);
    const rot = this.walkAmt > 0.3 ? this.moveAng : aim;
    this.legs
      .setPosition(x - Math.cos(rot) * (stride ? 0 : 2), y - Math.sin(rot) * (stride ? 0 : 2))
      .setRotation(rot)
      .setFlipY(stride && swing < 0)
      .setScale(stride ? 0.7 + 0.3 * Math.abs(swing) : 1, stride ? 1.15 : 1)
      .setVisible(true);
  }

  private walk(world: World, dt: number): void {
    const p = world.player;
    const dx = p.x - this.lastX;
    const dy = p.y - this.lastY;
    this.lastX = p.x;
    this.lastY = p.y;
    const moved = Math.sqrt(dx * dx + dy * dy);
    // NaN после сброса и прыжок через карту (рестарт, смена квартала) — не шаг
    const walking = p.alive && moved > 0.05 && moved < 20;
    this.walkAmt += ((walking ? 1 : 0) - this.walkAmt) * (1 - Math.exp(-12 * dt));
    if (!walking) return;
    this.moveAng = Math.atan2(dy, dx);
    const stride = Math.max(1, feel.walk.stride);
    this.gait += (moved / stride) * Math.PI;
    this.stepLeft -= moved;
    if (this.stepLeft > 0) return;
    this.stepLeft = stride;
    this.foot = -this.foot;
    const ux = dx / moved;
    const uy = dy / moved;
    this.dust.burst(p.x - ux * 4 - uy * this.foot * 2.5, p.y - uy * 4 + ux * this.foot * 2.5, 2, {
      color: DUST,
      angle: Math.atan2(-uy, -ux),
      spread: 1.8,
      speed: [6, 26],
      life: [0.25, 0.4],
      size: 1.6,
    });
  }

  private renderPlayer(world: World, dt: number): void {
    const p = world.player;
    const cos = Math.cos(p.angle);
    const sin = Math.sin(p.angle);
    if (p.alive !== !this.playerDead) {
      this.playerDead = !p.alive;
      this.deathT = 0;
      if (this.playerDead) this.player.setTint(COLOR.red).setTintMode(Phaser.TintModes.FILL);
      else this.player.clearTint();
    }
    this.walk(world, dt);
    const blink = p.alive && p.invuln > 0 && Math.floor(world.time / 0.06) % 2 === 0;
    // корпус: отдача толкает назад, при ходьбе покачивается и пружинит
    const sway = Math.sin(this.gait) * this.walkAmt;
    const push = this.recoil * feel.recoil.body;
    let rot = p.angle + feel.walk.lean * sway;
    let bodyScale = 1 + feel.walk.bob * Math.abs(sway);
    if (!p.alive) {
      // падает с поворотом
      this.deathT += dt;
      const D = feel.death;
      const u = Math.min(1, this.deathT / Math.max(0.01, D.playerTime));
      const e = 1 - (1 - u) * (1 - u);
      rot = p.angle + D.playerTurn * e;
      bodyScale = 1 - 0.25 * e;
    }
    // герой нарисован с оружием в руках: спрайт меняется вместе с оружием, отдельный ствол не рисуется
    const armedKey = `player-${p.weapon}`;
    const armed = hasArt(armedKey);
    if (armed) {
      if (this.player.texture.key !== armedKey)
        this.player.setTexture(armedKey).setOrigin(HERO_CX / this.player.frame.width, HERO_CY / this.player.frame.height);
      if (p.alive) {
        // монтировка: корпус доворачивается вслед за замахом; стволы: дёргает отдачей
        if (p.weapon === 'crowbar') {
          const arc = world.tuning.weapons.crowbar.arcDeg * DEG * 0.5 * world.mods.crowbarArc;
          const k = 1 - (1 - p.swing) * (1 - p.swing);
          rot += p.swing > 0 ? (-arc + 2 * arc * k) * 0.6 : -arc * 0.25;
        } else {
          // ствол сбоку от тела: корпус чуть довёрнут, чтобы дульный срез лёг ближе к линии прицела
          const tip = heroTip(armedKey);
          rot += -0.5 * Math.atan2(tip.y, tip.x) + this.tilt * (this.recoil / Math.max(0.01, this.recoilMax)) * 0.5;
        }
      }
    }
    this.renderLegs(p.x, p.y, p.angle, p.alive && armed);
    this.player
      .setPosition(p.x - cos * push, p.y - sin * push)
      .setRotation(rot)
      .setScale(bodyScale)
      .setAlpha(blink ? 0.45 : 1);
    this.playerHalo.setPosition(p.x, p.y);

    // оружие: монтировка машет по дуге, стволы откатываются и дёргаются от отдачи
    const key = `w-${p.weapon}`;
    if (this.weapon.texture.key !== key) this.weapon.setTexture(key);
    const crow = world.tuning.weapons.crowbar;
    const arcHalf = crow.arcDeg * DEG * 0.5 * world.mods.crowbarArc;
    let wa = p.angle;
    let dist = 7 - this.recoil;
    if (p.weapon === 'crowbar') {
      if (p.swing > 0) {
        const k = 1 - (1 - p.swing) * (1 - p.swing);
        wa = p.angle - arcHalf + 2 * arcHalf * k;
        dist = 10;
      } else {
        wa = p.angle - arcHalf * 0.8; // занесена для следующего удара
        dist = 6;
      }
    } else wa += this.tilt * (this.recoil / Math.max(0.01, this.recoilMax));
    const ws = 1 + this.punch * 0.5;
    this.weapon
      .setPosition(p.x + Math.cos(wa) * dist, p.y + Math.sin(wa) * dist)
      .setRotation(wa)
      .setScale(p.weapon === 'crowbar' && p.swing > 0 ? 1.3 : ws)
      .setVisible(p.alive && !armed);

    // дуга монтировки: три пиксельных кадра бегут за монтировкой и не вылезают за зону удара
    if (p.weapon === 'crowbar' && p.swing > 0) {
      this.arcFrame = Math.min(2, Math.floor(p.swing * 3));
      this.swipeAlpha = feel.swingArc.alpha;
      const len = ARC_FRAMES[this.arcFrame].deg * DEG;
      const lo = p.angle - arcHalf + len / 2;
      const hi = p.angle + arcHalf - len / 2;
      this.arcAngle = Math.min(Math.max(wa - len / 2, lo), Math.max(lo, hi));
    } else if (this.swipeAlpha > 0) {
      this.arcFrame = 2;
      this.swipeAlpha -= dt * feel.swingArc.fade;
    }
    if (this.swipeAlpha > 0.02 && p.alive) {
      this.arc
        .setTexture(`arc-${this.arcFrame}`)
        .setPosition(p.x, p.y)
        .setRotation(this.arcAngle)
        .setScale((crow.range * world.mods.crowbarRange - 2) / ARC_R)
        .setAlpha(this.swipeAlpha)
        .setVisible(true);
    } else if (this.arc.visible) this.arc.setVisible(false);

    // вспышка у дульного среза: мягкий ореол и пиксельная звезда, кадры чередуются
    if (this.muzzleTime > 0 && p.alive) {
      this.muzzleTime -= dt;
      const k = Math.max(0, this.muzzleTime / this.muzzleMax);
      let mx: number;
      let my: number;
      if (armed) {
        const t = heroTip(armedKey);
        const r = this.player.rotation;
        const lx = t.x + 1 - this.recoil;
        mx = this.player.x + Math.cos(r) * lx - Math.sin(r) * t.y;
        my = this.player.y + Math.sin(r) * lx + Math.cos(r) * t.y;
      } else {
        const tip = dist + this.weapon.displayWidth * 0.5 + 2;
        mx = p.x + Math.cos(wa) * tip;
        my = p.y + Math.sin(wa) * tip;
      }
      this.muzzle
        .setPosition(mx, my)
        .setScale(this.muzzleScale * (0.6 + 0.4 * k))
        .setAlpha(0.5 + 0.5 * k)
        .setVisible(true);
      const frame = Math.floor((this.muzzleMax - this.muzzleTime) / Math.max(0.005, feel.muzzle.frame)) % 2;
      this.star
        .setTexture(`${this.muzzleBig ? 'muz' : 'muzs'}-${frame}`)
        .setPosition(mx, my)
        .setRotation(wa)
        .setVisible(true);
    } else if (this.muzzle.visible) {
      this.muzzle.setVisible(false);
      this.star.setVisible(false);
    }

    // «щёлк» пустого ствола
    if (this.clickTime > 0) {
      this.clickTime -= dt;
      const k = this.clickTime / 0.35;
      this.click
        .setPosition(p.x, p.y - 12 - (1 - k) * 8)
        .setAlpha(Math.min(1, k * 2))
        .setVisible(true);
    } else if (this.click.visible) this.click.setVisible(false);
  }
}
