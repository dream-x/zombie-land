import * as Phaser from 'phaser';
import { CELL, STEP, ZOOM } from '../core/config';
import { t } from '../core/i18n';
import { logEvent } from '../core/metrics';
import { readParams } from '../core/params';
import { settings } from '../core/settings';
import { createRng } from '../core/rng';
import type { Rng } from '../core/rng';
import { bindLab } from '../core/lab';
import { createLabBadge, createLabFloat } from '../ui/lab';
import { DIFFICULTY, type DifficultyId } from '../systems/difficulty';
import {
  createArena,
  createWorld,
  isSolidCell,
  loadTuning,
  setSolid,
  spawnPickup,
  spawnZombie,
  step,
} from '../systems/world';
import type { Arena, Tuning, World, ZombieKind } from '../systems/world';
import { createPause } from '../ui/pause';
import { createHud } from '../ui/hud';
import type { Hud } from '../ui/hud';
import { drawArena } from '../view/arenaView';
import { LightView, light } from '../view/lightView';
import { buildTextures } from '../view/sprites';
import { SlimeView } from '../view/slimeView';
import { WorldView } from '../view/worldView';
import { PlayerRig } from './rig';

const ARENA_W = 30;
const ARENA_H = 17;
const START_X = 14 * CELL;
const START_Y = 8.5 * CELL;
const DEAD_TIME = 1.5;

// Тир M01/M02/M04: движение, три оружия, четыре вида зомби, дроп. Запуск: ?gym=combat
export class CombatScene extends Phaser.Scene {
  private world!: World;
  private tuning!: Tuning;
  private arena!: Arena;
  private view!: WorldView;
  private slime!: SlimeView;
  private hud!: Hud;
  private light!: LightView;
  private help!: HTMLDivElement;
  private deadPlate!: HTMLDivElement;
  private spawnRng!: Rng;
  private seed = 1;
  private acc = 0;
  private deadTimer = 0;
  private rig!: PlayerRig;
  /** сложность этого боя: выбор в настройках действует после перезапуска */
  private diff: DifficultyId = 'normal';

  constructor() {
    super('combat');
  }

  create(): void {
    buildTextures(this);
    this.seed = readParams(location.search, navigator.language).seed;
    this.tuning = loadTuning();
    this.arena = createArena(ARENA_W, ARENA_H);
    const block = (x: number, y: number, w: number, h: number): void => {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) setSolid(this.arena, x + i, y + j);
    };
    block(8, 4, 2, 3);
    block(19, 9, 3, 2);
    block(13, 12, 1, 3);
    block(23, 3, 2, 2);
    drawArena(this, this.arena, [
      { type: 'hazard', cx: 1, cy: 1, w: 6, h: 1 },
      { type: 'hazard', cx: 23, cy: 15, w: 6, h: 1 },
      { type: 'text', x: 10.5, y: 2.2, text: t('floor.warn1'), size: 8 },
      { type: 'text', x: 3.4, y: 13.6, text: t('floor.warn3'), size: 6, angle: -8 },
    ]);

    this.view = new WorldView(this);
    this.slime = new SlimeView(this, this.view);
    this.rig = new PlayerRig(this);
    this.light = new LightView(this);
    this.cameras.main.setZoom(ZOOM);
    this.cameras.main.setBounds(-CELL * 4, -CELL * 3, ARENA_W * CELL + CELL * 8, ARENA_H * CELL + CELL * 6);

    this.hud = createHud();
    this.view.onDryFire = (w): void => this.hud.dryFire(w);
    const pause = createPause({
      info: () => ({
        where: t('gym.help.title'),
        stats: [
          { label: t('city.score'), value: this.world.stats.score },
          { label: t('pause.stat.kills'), value: this.world.stats.kills },
          { label: t('pause.stat.time'), value: this.world.time, kind: 'time' },
          { label: t('pause.stat.shots'), value: this.world.stats.shotsFired },
        ],
        chips: [],
        difficulty: this.diff,
        next: 'restart',
      }),
      restart: () => this.restart(),
      menu: () => location.assign(location.pathname),
    });
    this.pauseGate = pause.gate;
    const ui = document.getElementById('ui')!;
    this.help = document.createElement('div');
    this.help.className = 'plate gym-help';
    this.help.innerHTML =
      `<b>${t('gym.help.title')}</b>` +
      ['move', 'weapons', 'spawn', 'util', 'panel'].map((k) => `<div>${t(`gym.help.${k}`)}</div>`).join('');
    this.deadPlate = document.createElement('div');
    this.deadPlate.className = 'plate gym-dead';
    this.deadPlate.textContent = t('gym.dead');
    this.deadPlate.hidden = true;
    ui.append(this.help, this.deadPlate);
    // лаборатория: сохранённые и подкрученные числа ложатся в живые объекты сцены; F2 — она же поверх игры
    const unbindLab = bindLab({ ...this.tuning });
    const labFloat = createLabFloat();
    const labBadge = createLabBadge('hud');
    document.getElementById('ui')!.append(labBadge.el);

    const onKey = (e: KeyboardEvent): void => this.onKey(e);
    window.addEventListener('keydown', onKey);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('keydown', onKey);
      this.hud.destroy();
      pause.destroy();
      this.help.remove();
      this.deadPlate.remove();
      unbindLab();
      labFloat.destroy();
      labBadge.destroy();
    });

    this.restart();
    window.__GAME__.spawn = (kind: ZombieKind, n = 1): void => this.spawn(kind, n);
    window.__GAME__.ready = true;
  }

  /** Тот же объект tuning: правки панели переживают перезапуск */
  private restart(): void {
    this.diff = settings().difficulty;
    this.world = createWorld({
      seed: this.seed,
      arena: this.arena,
      tuning: this.tuning,
      playerX: START_X,
      playerY: START_Y,
      difficulty: DIFFICULTY[this.diff],
    });
    this.spawnRng = createRng(this.seed + 7);
    this.view.reset();
    this.light.reset();
    this.slime.reset();
    this.acc = 0;
    this.deadTimer = 0;
    this.deadPlate.hidden = true;
    this.rig.resetCamera(START_X, START_Y);
    // первые секунды не пустые: зомби уже идут, лут уже лежит
    const w = this.world;
    for (const [x, y] of [
      [19.5, 6.5],
      [20.5, 8],
      [18.5, 11.5],
      [8.5, 9.5],
    ])
      spawnZombie(w, 'shambler', x * CELL, y * CELL);
    spawnZombie(w, 'runner', 26 * CELL, 6 * CELL);
    spawnPickup(w, 'shells', 11 * CELL, 8 * CELL);
    spawnPickup(w, 'medkit', 22.5 * CELL, 12.5 * CELL);
    spawnPickup(w, 'uziAmmo', 17 * CELL, 5 * CELL);
    spawnPickup(w, 'medkit', 4 * CELL, 4 * CELL);
    spawnPickup(w, 'shells', 26 * CELL, 13 * CELL);
  }

  /** Зомби появляются на свободной клетке не ближе 6 клеток от игрока */
  private spawn(kind: ZombieKind, n: number): void {
    const p = this.world.player;
    for (let i = 0; i < n; i++) {
      let x = 0;
      let y = 0;
      for (let tries = 0; tries < 40; tries++) {
        const cx = this.spawnRng.int(1, ARENA_W - 2);
        const cy = this.spawnRng.int(1, ARENA_H - 2);
        x = (cx + 0.5) * CELL;
        y = (cy + 0.5) * CELL;
        if (!isSolidCell(this.arena, cx, cy) && Math.hypot(x - p.x, y - p.y) >= 6 * CELL) break;
      }
      spawnZombie(this.world, kind, x, y);
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    const w = this.world;
    switch (e.code) {
      case 'KeyZ':
        this.spawn('shambler', 5);
        break;
      case 'KeyX':
        this.spawn('runner', 3);
        break;
      case 'KeyC':
        this.spawn('fatty', 1);
        break;
      case 'KeyV':
        this.spawn('spitter', 1);
        break;
      case 'KeyB':
        for (let i = 0; i < 20; i++)
          this.spawn(i < 11 ? 'shambler' : i < 16 ? 'runner' : i < 18 ? 'spitter' : 'fatty', 1);
        break;
      case 'KeyN':
        w.zombies.length = 0;
        break;
      case 'KeyH':
        if (!w.player.alive) break;
        w.player.hp = w.player.maxHp;
        w.player.ammo.shells = this.tuning.weapons.shotgun.maxAmmo;
        w.player.ammo.uzi = this.tuning.weapons.uzi.maxAmmo;
        break;
      case 'KeyR':
        this.restart();
        break;
      case 'Tab':
      case 'F1':
        this.help.hidden = !this.help.hidden;
        e.preventDefault();
        break;
    }
  }

  private pauseGate: () => boolean = () => false;

  update(_time: number, deltaMs: number): void {
    if (this.pauseGate()) return;
    // замедление после смерти игрока или босса — во view, числа в feel.json
    const dt = this.view.slow(Math.min(deltaMs / 1000, 0.25)) * settings().speed;
    const w = this.world;
    const p = w.player;
    this.rig.readAim(w);

    // хит-стоп: симуляция замирает, картинка и тряска — нет
    if (this.view.hitStop > 0) this.view.hitStop -= dt;
    else {
      this.acc += dt;
      while (this.acc >= STEP) {
        this.acc -= STEP;
        step(w, this.rig.readInput(w), STEP);
        this.view.onEvents(w);
        this.light.onEvents(w);
        this.slime.onEvents(w);
        if (this.view.hitStop > 0) {
          this.acc = 0;
          break;
        }
      }
    }

    if (!p.alive) {
      if (this.deadTimer === 0) {
        this.deadPlate.hidden = false;
        logEvent('playerDied');
      }
      this.deadTimer += dt;
      if (this.deadTimer >= DEAD_TIME) this.restart();
    }

    this.view.render(this.world, dt);
    this.slime.render(this.world, dt);
    this.rig.updateCamera(w, this.view, dt);
    this.light.render(this.world, light.ambient.arena, dt);
    this.updateHud();
  }

  private updateHud(): void {
    const w = this.world;
    const p = w.player;
    this.hud.update({
      hp: p.hp,
      maxHp: p.maxHp,
      weapon: p.weapon,
      shells: p.ammo.shells,
      uzi: p.ammo.uzi,
      stamina: p.stamina / this.world.tuning.weapons.crowbar.stamina,
      score: w.stats.score,
      mult: 1,
      level: 1,
      wave: 1,
      waves: 1,
      exitSeconds: null,
    });
    const m = window.__metrics;
    m.kills = w.stats.kills;
    m.shots = w.stats.shotsFired;
    m.playerHp = p.hp;
    m.zombies = w.zombies.length;
    m.decals = this.view.decalCount;
    if (w.stats.kills > 0 && !m.completed) {
      m.completed = true;
      logEvent('firstKill');
    }
  }
}
