import * as Phaser from 'phaser';
import { playSound } from '../core/audio';
import { COLOR } from '../core/config';
import bossFeelData from '../data/tuning/bossFeel.json';
import type { Boss, BossZone, SimEvent, World } from '../systems/world';
import { BOSS_FRAMES, ensureBossTextures, regenOffset } from './bossSprites';
import { Sparks } from './fx';
import { BLOT_VARIANTS } from './sprites';
import { feel } from './worldView';

/** Числа отклика босса; панель настройки правит этот же объект */
export const bossFeel = bossFeelData;

const ADD = Phaser.BlendModes.ADD;
const DECALS = 24;
type Tint = 'none' | 'fill' | 'rage';

/** Куда писать тряску и хит-стоп: WorldView сцены */
export interface Juice {
  trauma: number;
  hitStop: number;
  kickX: number;
  kickY: number;
}

interface Rig {
  halo: Phaser.GameObjects.Image;
  body: Phaser.GameObjects.Image;
  /** пульсирующий ореол нароста regen */
  pulse: Phaser.GameObjects.Image | null;
  key: string;
  tint: Tint;
  tick: number;
  seen: number;
}

/** Рисует боссов, их телеграфы, снаряды и мины; отвечает на события босса соком и звуком. Решений не принимает. */
export class BossView {
  private readonly scene: Phaser.Scene;
  private readonly juice: Juice;
  private readonly sparks: Sparks;
  private readonly rigs = new Map<number, Rig>();
  private readonly flashUntil = new Map<number, number>();
  private readonly zones: Phaser.GameObjects.Graphics;
  private readonly waves: Phaser.GameObjects.Graphics;
  private readonly shots: Phaser.GameObjects.Image[] = [];
  private readonly shotHalos: Phaser.GameObjects.Image[] = [];
  private readonly mines: Phaser.GameObjects.Image[] = [];
  private readonly decals: Phaser.GameObjects.Image[] = [];
  private decalNext = 0;
  private readonly quad = [new Phaser.Math.Vector2(), new Phaser.Math.Vector2(), new Phaser.Math.Vector2(), new Phaser.Math.Vector2()];
  private frame = 0;

  constructor(scene: Phaser.Scene, juice: Juice) {
    this.scene = scene;
    this.juice = juice;
    this.sparks = new Sparks(scene, 260, 13);
    this.zones = scene.add.graphics().setDepth(4);
    this.waves = scene.add.graphics().setDepth(13);
  }

  /** Новый мир: убрать всё, что копилось */
  reset(): void {
    for (const r of this.rigs.values()) this.dropRig(r);
    this.rigs.clear();
    this.flashUntil.clear();
    this.sparks.clear();
    this.zones.clear();
    this.waves.clear();
    for (const d of this.decals) d.setVisible(false);
    for (const s of this.shots) s.setVisible(false);
    for (const s of this.shotHalos) s.setVisible(false);
    for (const m of this.mines) m.setVisible(false);
  }

  private dropRig(r: Rig): void {
    r.halo.destroy();
    r.body.destroy();
    r.pulse?.destroy();
  }

  /** Вызывать после каждого step(): события живут один шаг */
  onEvents(world: World): void {
    for (const e of world.events) this.onEvent(world, e);
  }

  private shake(trauma: number, stop: number): void {
    this.juice.trauma = Math.min(1, this.juice.trauma + trauma);
    this.juice.hitStop = Math.max(this.juice.hitStop, stop);
  }

  private onEvent(world: World, e: SimEvent): void {
    const F = bossFeel;
    switch (e.type) {
      case 'bossSpawn':
        playSound('bossRoar', e.mini ? { pitch: 1.6, volume: 0.6 } : undefined);
        this.shake(e.mini ? 0.2 : F.spawnTrauma, 0);
        this.sparks.burst(e.x, e.y, e.mini ? 10 : 30, { color: COLOR.zombie, speed: [40, 220], life: [0.2, 0.5], size: 3 });
        break;
      case 'bossTelegraph':
        playSound('bossTelegraph', e.kind === 'rifle' ? { pitch: 1.5, volume: 0.6 } : undefined);
        break;
      case 'bossAttack':
        if (e.kind === 'shockwave') {
          playSound('bossWave');
          this.shake(F.waveTrauma, F.waveStop);
          this.sparks.burst(e.x, e.y, 40, { color: COLOR.zombie, speed: [160, 420], life: [0.2, 0.4], size: 3 });
        } else if (e.kind === 'charge') playSound('bossRoar', { pitch: 1.5, volume: 0.7 });
        else if (e.kind === 'summon') playSound('bossRoar', { pitch: 0.8, volume: 0.8 });
        else if (e.kind === 'mines') playSound('spit', { pitch: 0.6 });
        break;
      case 'bossShot':
        if (e.kind === 'rifle') playSound('uzi', { pitch: 0.7 });
        else playSound('spit', { pitch: 0.8 });
        break;
      case 'bossHit': {
        const f = feel[e.by];
        // под очередью узи вспышка не должна залить босса белым насовсем: между вспышками пауза
        if (world.time >= (this.flashUntil.get(e.id) ?? 0) + F.flashGap) this.flashUntil.set(e.id, world.time + F.flash);
        this.shake(f.trauma * F.hitTraumaMul, e.blocked ? 0 : f.hitStop);
        if (e.blocked) {
          // броня: искры летят обратно в стрелка, звук — лязг
          playSound('bossClang');
          this.sparks.burst(e.x, e.y, 3, {
            color: COLOR.yellow,
            angle: e.angle + Math.PI,
            spread: 1.4,
            speed: [60, 170],
            life: [0.08, 0.2],
            size: 1.5,
          });
        } else {
          playSound(e.by === 'crowbar' ? 'crowbarHit' : 'zombieHit');
          this.sparks.burst(e.x, e.y, e.by === 'crowbar' ? 10 : 3, {
            color: COLOR.zombie,
            angle: e.angle + Math.PI,
            spread: 1.6,
            speed: [40, 170],
            life: [0.12, 0.3],
          });
        }
        break;
      }
      case 'bossPhase':
        playSound('bossRoar', { pitch: e.enraged ? 1.25 : 1 });
        this.shake(F.phaseTrauma, F.phaseStop);
        this.sparks.burst(e.x, e.y, 46, {
          color: e.enraged ? COLOR.red : COLOR.zombie,
          speed: [80, 320],
          life: [0.25, 0.6],
          size: 3,
        });
        break;
      case 'bossStunned':
        playSound('bossWave', { pitch: 1.3 });
        this.shake(F.stunTrauma, F.stunStop);
        this.sparks.burst(e.x, e.y, 22, { color: COLOR.paper, speed: [60, 260], life: [0.15, 0.4], size: 2.4 });
        break;
      case 'bossMineBlast':
        playSound('explosion', { volume: 0.45, pitch: 1.3 });
        this.shake(F.mineTrauma, 0);
        this.sparks.burst(e.x, e.y, 16, { color: COLOR.zombie, speed: [60, 240], life: [0.2, 0.45], size: 2.6 });
        this.sparks.burst(e.x, e.y, 6, { color: COLOR.red, speed: [40, 160], life: [0.15, 0.3], size: 2 });
        this.addDecal(e.x, e.y, 1.3);
        break;
      case 'bossDied': {
        playSound('explosion', { volume: e.mini ? 0.5 : 0.8 });
        playSound('zombieDie', { pitch: 0.6 });
        this.shake(e.mini ? 0.5 : F.deathTrauma, e.mini ? F.miniDeathStop : F.deathStop);
        this.flashUntil.delete(e.id);
        this.sparks.burst(e.x, e.y, e.mini ? 24 : 70, { color: COLOR.zombie, speed: [60, 380], life: [0.25, 0.7], size: 3.4 });
        this.sparks.burst(e.x, e.y, e.mini ? 6 : 20, { color: COLOR.paper, speed: [80, 300], life: [0.2, 0.5], size: 2 });
        const n = e.mini ? 2 : 6;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          const d = Math.random() * (e.mini ? 8 : 20);
          this.addDecal(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, e.mini ? 1.5 : 2.6);
        }
        break;
      }
    }
  }

  /** Клякса на полу: от босса остаётся больше, чем от толстяка */
  private addDecal(x: number, y: number, scale: number): void {
    const i = this.decalNext;
    this.decalNext = (i + 1) % DECALS;
    let d = this.decals[i];
    if (!d) d = this.decals[i] = this.scene.add.image(0, 0, 'blot-0').setDepth(3).setAlpha(0.75);
    d.setTexture(`blot-${Math.floor(Math.random() * BLOT_VARIANTS)}`)
      .setPosition(x, y)
      .setAngle(Math.random() * 360)
      .setScale(scale * (0.85 + Math.random() * 0.3))
      .setVisible(true);
  }

  /** Каждый кадр: читает состояние мира и двигает спрайты. dt — время кадра, с */
  render(world: World, dt: number): void {
    this.frame++;
    this.zones.clear();
    this.waves.clear();
    for (const b of world.bosses) this.renderBoss(world, b);
    for (const [id, r] of this.rigs) {
      if (r.seen === this.frame) continue;
      this.dropRig(r);
      this.rigs.delete(id);
    }
    this.renderMines(world);
    this.renderShots(world);
    this.sparks.update(dt);
  }

  private rig(b: Boss): Rig {
    let r = this.rigs.get(b.id);
    if (!r) {
      const key = ensureBossTextures(this.scene, b.spec);
      r = {
        halo: this.scene.add.image(0, 0, 'halo-green').setBlendMode(ADD).setDepth(8),
        body: this.scene.add.image(0, 0, `${key}-0`).setDepth(9),
        pulse: b.spec.mod === 'regen' ? this.scene.add.image(0, 0, 'halo-green').setBlendMode(ADD).setDepth(10) : null,
        key,
        tint: 'none',
        tick: 0,
        seen: 0,
      };
      this.rigs.set(b.id, r);
    }
    return r;
  }

  private renderBoss(world: World, b: Boss): void {
    const T = world.tuning.boss;
    const r = this.rig(b);
    r.seen = this.frame;
    const size = b.r / T.chassis[b.spec.chassis].radius;
    const charging = b.state === 'attack' && b.attack === 'charge';
    const walking = b.state === 'move' || charging;
    const fps = b.spec.chassis === 'brute' ? 4 : charging ? 16 : 9;
    r.body.setTexture(`${r.key}-${walking ? Math.floor(world.time * fps) % BOSS_FRAMES : 0}`);

    let scale = size;
    let rot = b.angle;
    let ox = 0;
    let oy = 0;
    let fill = world.time < (this.flashUntil.get(b.id) ?? 0);
    const tick = Math.floor(world.time / 0.14);
    switch (b.state) {
      case 'intro': {
        // вырастает из пола с перелётом и мерцает
        const k = Math.min(1, b.stateTime / Math.max(0.01, T.common.introTime));
        scale *= 0.3 + 0.7 * k + Math.sin(k * Math.PI) * 0.25;
        fill = fill || (k < 0.7 && Math.floor(b.stateTime / 0.07) % 2 === 0);
        break;
      }
      case 'telegraph':
        scale *= 1 + 0.12 * Math.min(1, b.stateTime / 0.5);
        fill = fill || Math.floor(b.stateTime / 0.09) % 3 === 0;
        break;
      case 'roar':
        scale *= 1.18 + Math.sin(b.stateTime * 40) * 0.05;
        ox = Math.sin(b.stateTime * 90) * 1.5;
        oy = Math.cos(b.stateTime * 70) * 1.5;
        fill = fill || Math.floor(b.stateTime / 0.06) % 2 === 0;
        if (tick !== r.tick)
          this.sparks.burst(b.x, b.y, 6, {
            color: b.enraged ? COLOR.red : COLOR.zombie,
            speed: [80, 240],
            life: [0.2, 0.4],
            size: 2.4,
          });
        break;
      case 'stunned':
        // оглушён: мотает головой, над ним жёлтые искры — окно для урона
        rot += Math.sin(b.stateTime * 22) * 0.18;
        scale *= 0.94;
        if (tick !== r.tick)
          this.sparks.burst(b.x, b.y - b.r, 3, { color: COLOR.yellow, speed: [30, 90], life: [0.2, 0.4], size: 2 });
        break;
      case 'recover':
        scale *= 0.96;
        break;
      default:
        if (b.spec.chassis === 'crawler') rot += Math.sin(world.time * 18) * 0.08;
        else if (b.spec.chassis === 'brute') rot += Math.sin(world.time * 5) * 0.06;
        else if (b.spec.chassis === 'truck') oy = Math.sin(world.time * 50) * 0.4;
    }
    r.tick = tick;

    const tint: Tint = fill ? 'fill' : b.enraged ? 'rage' : 'none';
    if (tint !== r.tint) {
      r.tint = tint;
      r.body.clearTint();
      if (tint === 'fill') r.body.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      else if (tint === 'rage') r.body.setTint(0xff8a8a).setTintMode(Phaser.TintModes.MULTIPLY);
    }
    r.body.setPosition(b.x + ox, b.y + oy).setRotation(rot).setScale(scale);
    const glow = b.spec.chassis === 'cyborg' || b.spec.chassis === 'truck' ? 0.55 : 0.9;
    r.halo
      .setPosition(b.x, b.y)
      .setScale((b.r / 15) * (2.1 + (b.state === 'telegraph' ? 0.5 : 0)))
      .setAlpha(glow);

    if (r.pulse) {
      const o = regenOffset(b.spec.chassis);
      const cos = Math.cos(rot) * scale;
      const sin = Math.sin(rot) * scale;
      const healing = b.sinceHurt >= T.mods.regenDelay && b.hp < b.maxHp;
      r.pulse
        .setPosition(b.x + o.x * cos - o.y * sin, b.y + o.x * sin + o.y * cos)
        .setScale(healing ? 0.55 + Math.sin(world.time * 9) * 0.2 : 0.3)
        .setAlpha(healing ? 1 : 0.6);
      if (healing && this.frame % 8 === 0)
        this.sparks.burst(r.pulse.x, r.pulse.y, 1, { color: COLOR.zombie, speed: [20, 50], life: [0.3, 0.5], size: 2 });
    }

    if (b.zone && b.attack) this.renderZone(world, b, b.zone);
  }

  private renderZone(world: World, b: Boss, zone: BossZone): void {
    const W = world.tuning.boss.weapons;
    const active = b.state === 'attack';
    if (active && zone.type === 'ring') {
      // волна: зелёное кольцо разбегается от босса до края зоны
      const q = Math.min(1, b.stateTime / Math.max(0.01, W.shockwave.ringTime));
      const rad = zone.inner + (zone.outer - zone.inner) * q;
      this.waves.lineStyle(7, COLOR.zombie, 1 - q * 0.4).strokeCircle(zone.x, zone.y, rad);
      this.waves.lineStyle(2, COLOR.paper, 1 - q * 0.6).strokeCircle(zone.x, zone.y, rad + 4);
      return;
    }
    if (active && zone.type === 'cone' && b.attack === 'flame') {
      // струя слизи: частицы летят по конусу на всю его длину
      this.sparks.burst(zone.x + Math.cos(zone.angle) * b.r, zone.y + Math.sin(zone.angle) * b.r, 4, {
        color: COLOR.zombie,
        angle: zone.angle,
        spread: zone.half * 2,
        speed: [zone.range * 3, zone.range * 5.6],
        life: [0.25, 0.45],
        size: 3.2,
      });
    }
    if (active && b.attack !== 'flame' && b.attack !== 'charge') return;
    const k = active ? 1 : Math.min(1, b.stateTime / Math.max(0.5, W[b.attack!].telegraph));
    this.drawZone(zone, k, world.time);
  }

  /** Красная разметка зоны удара: контур сразу, заливка растёт до момента удара, в конце мигает */
  private drawZone(zone: BossZone, k: number, time: number): void {
    const F = bossFeel;
    const g = this.zones;
    const blink = k > 0.7 && k < 1 && Math.floor(time / 0.06) % 2 === 0;
    const fill = F.zoneFill + (blink ? 0.14 : 0);
    const full = F.zoneFillFull;
    const line = F.zoneLine * (0.55 + 0.45 * k);
    const red = COLOR.red;
    switch (zone.type) {
      case 'line': {
        const thin = zone.width < 6;
        this.quadAt(zone, zone.length, zone.width);
        g.fillStyle(red, thin ? line : fill).fillPoints(this.quad, true);
        if (thin) break;
        g.lineStyle(1, red, line).strokePoints(this.quad, true, true);
        this.quadAt(zone, zone.length * k, zone.width);
        g.fillStyle(red, full).fillPoints(this.quad, true);
        break;
      }
      case 'ring': {
        // одна толстая обводка в WebGL рвётся на спицы — кольцо набирается тонкими
        g.lineStyle(4, red, fill + (full - fill) * k * 0.6);
        for (let r = zone.inner + 2; r < zone.outer; r += 4) g.strokeCircle(zone.x, zone.y, r);
        g.lineStyle(1, red, line).strokeCircle(zone.x, zone.y, zone.inner);
        g.lineStyle(2, red, line).strokeCircle(zone.x, zone.y, zone.outer);
        // бегущее кольцо показывает, сколько осталось до удара
        g.lineStyle(2, red, line).strokeCircle(zone.x, zone.y, zone.inner + (zone.outer - zone.inner) * k);
        break;
      }
      case 'cone': {
        const a0 = zone.angle - zone.half;
        const a1 = zone.angle + zone.half;
        g.fillStyle(red, fill).slice(zone.x, zone.y, zone.range, a0, a1).fillPath();
        g.lineStyle(1, red, line).slice(zone.x, zone.y, zone.range, a0, a1).strokePath();
        g.fillStyle(red, full).slice(zone.x, zone.y, zone.range * k, a0, a1).fillPath();
        break;
      }
      case 'circles':
        for (const c of zone.points) {
          g.fillStyle(red, fill).fillCircle(c.x, c.y, zone.r);
          g.lineStyle(1, red, line).strokeCircle(c.x, c.y, zone.r);
          g.fillStyle(red, full).fillCircle(c.x, c.y, zone.r * k);
        }
        break;
    }
  }

  private quadAt(zone: { x: number; y: number; angle: number }, length: number, width: number): void {
    const cos = Math.cos(zone.angle);
    const sin = Math.sin(zone.angle);
    const hx = -sin * width * 0.5;
    const hy = cos * width * 0.5;
    this.quad[0].set(zone.x + hx, zone.y + hy);
    this.quad[1].set(zone.x + cos * length + hx, zone.y + sin * length + hy);
    this.quad[2].set(zone.x + cos * length - hx, zone.y + sin * length - hy);
    this.quad[3].set(zone.x - hx, zone.y - hy);
  }

  private renderMines(world: World): void {
    const ms = world.bossMines;
    const fuse = Math.max(0.01, world.tuning.boss.weapons.mines.fuse);
    const g = this.zones;
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i];
      let img = this.mines[i];
      if (!img) img = this.mines[i] = this.scene.add.image(0, 0, 'boss-mine').setDepth(5);
      const q = 1 - Math.max(0, m.fuse) / fuse;
      // чем ближе взрыв, тем чаще мигает
      const lit = Math.sin(q * q * 60) > 0;
      img
        .setPosition(m.x, m.y)
        .setScale(lit ? 1.35 : 1.05)
        .setVisible(true);
      g.fillStyle(COLOR.red, bossFeel.zoneFill).fillCircle(m.x, m.y, m.r);
      g.fillStyle(COLOR.red, bossFeel.zoneFillFull).fillCircle(m.x, m.y, m.r * q);
      g.lineStyle(lit ? 2 : 1, COLOR.red, bossFeel.zoneLine).strokeCircle(m.x, m.y, m.r);
    }
    for (let i = ms.length; i < this.mines.length && this.mines[i].visible; i++) this.mines[i].setVisible(false);
  }

  private renderShots(world: World): void {
    const ss = world.bossShots;
    for (let i = 0; i < ss.length; i++) {
      const s = ss[i];
      let img = this.shots[i];
      if (!img) {
        this.shotHalos[i] = this.scene.add.image(0, 0, 'halo-green').setBlendMode(ADD).setDepth(10);
        img = this.shots[i] = this.scene.add.image(0, 0, 'px').setDepth(10);
      }
      const spit = s.kind === 'spit';
      // плевок — зелёный ком с ореолом, пуля винтовки — красная строчка
      if (spit) img.setTint(COLOR.zombie).setScale(3).setRotation(world.time * 10);
      else img.setTint(COLOR.red).setScale(5, 1).setRotation(Math.atan2(s.vy, s.vx));
      img.setPosition(s.x, s.y).setVisible(true);
      this.shotHalos[i]
        .setPosition(s.x, s.y)
        .setScale(0.6 + Math.sin(world.time * 30) * 0.08)
        .setVisible(spit);
    }
    for (let i = ss.length; i < this.shots.length && this.shots[i].visible; i++) {
      this.shots[i].setVisible(false);
      this.shotHalos[i].setVisible(false);
    }
  }
}
