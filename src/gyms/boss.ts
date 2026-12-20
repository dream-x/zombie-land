import * as Phaser from 'phaser';
import { CELL, STEP, ZOOM } from '../core/config';
import { t } from '../core/i18n';
import { logEvent } from '../core/metrics';
import { readParams } from '../core/params';
import { settings } from '../core/settings';
import { bindLab } from '../core/lab';
import { createLabBadge, createLabFloat } from '../ui/lab';
import { DIFFICULTY, type DifficultyId } from '../systems/difficulty';
import { createArena, createWorld, generateBoss, loadTuning, setSolid, spawnBoss, step } from '../systems/world';
import type { Arena, BossSpec, Tuning, World } from '../systems/world';
import { createBossBar } from '../ui/bossBar';
import type { BossBar } from '../ui/bossBar';
import { createHud } from '../ui/hud';
import type { Hud } from '../ui/hud';
import { createPause } from '../ui/pause';
import { addDarkness, drawArena } from '../view/arenaView';
import { BossView } from '../view/bossView';
import { buildTextures } from '../view/sprites';
import { WorldView } from '../view/worldView';
import { PlayerRig } from './rig';

const ARENA_W = 26;
const ARENA_H = 18;
const START_X = 8 * CELL;
const START_Y = 9 * CELL;
const BOSS_X = 19 * CELL;
const BOSS_Y = 9 * CELL;
const COLUMNS = [[7, 5], [17, 5], [7, 11], [17, 11]];
const DEAD_TIME = 1.5;
const NEXT_TIME = 3;

// Тир M12: генератор боссов. Запуск: ?gym=boss&seed=N&level=L
export class BossScene extends Phaser.Scene {
  private world!: World;
  private tuning!: Tuning;
  private arena!: Arena;
  private view!: WorldView;
  private bossView!: BossView;
  private bar!: BossBar;
  private hud!: Hud;
  private dark!: Phaser.GameObjects.Image;
  private help!: HTMLDivElement;
  private plate!: HTMLDivElement;
  private rig!: PlayerRig;
  private seed = 1;
  private level = 1;
  private spec!: BossSpec;
  private prev: BossSpec | undefined;
  private acc = 0;
  private deadTimer = 0;
  private wonTimer = 0;
  private pauseGate: () => boolean = () => false;
  /** сложность этого боя: выбор в настройках действует после перезапуска */
  private diff: DifficultyId = 'normal';

  constructor() {
    super('boss');
  }

  create(): void {
    buildTextures(this);
    const params = readParams(location.search, navigator.language);
    this.seed = params.seed;
    this.level = params.level;
    this.tuning = loadTuning();
    this.arena = createArena(ARENA_W, ARENA_H);
    for (const [x, y] of COLUMNS) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) setSolid(this.arena, x + i, y + j);
    drawArena(this, this.arena, [
      { type: 'hazard', cx: 1, cy: 1, w: ARENA_W - 2, h: 1 },
      { type: 'hazard', cx: 1, cy: ARENA_H - 2, w: ARENA_W - 2, h: 1 },
      { type: 'text', x: 10.2, y: 8.4, text: t('floor.warn1'), size: 8 },
    ]);

    this.view = new WorldView(this);
    this.bossView = new BossView(this, this.view);
    this.rig = new PlayerRig(this);
    this.dark = addDarkness(this);
    this.cameras.main.setZoom(ZOOM);
    this.cameras.main.setBounds(-CELL * 4, -CELL * 3, ARENA_W * CELL + CELL * 8, ARENA_H * CELL + CELL * 6);

    this.hud = createHud();
    this.view.onDryFire = (w): void => this.hud.dryFire(w);
    this.bar = createBossBar();
    const pause = createPause({
      info: () => ({
        where: `${t('gym.boss.title')} · ${t('boss.level', { level: this.level })}`,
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
      restart: () => this.start(),
      menu: () => location.assign(location.pathname),
    });
    this.pauseGate = pause.gate;
    const ui = document.getElementById('ui')!;
    this.help = document.createElement('div');
    this.help.className = 'plate gym-help';
    this.help.innerHTML =
      `<b>${t('gym.boss.title')}</b>` +
      ['gym.boss.move', 'gym.boss.keys', 'gym.boss.tips', 'gym.help.panel'].map((k) => `<div>${t(k)}</div>`).join('');
    this.plate = document.createElement('div');
    this.plate.hidden = true;
    ui.append(this.help, this.plate);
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
      this.bar.destroy();
      pause.destroy();
      this.help.remove();
      this.plate.remove();
      unbindLab();
      labFloat.destroy();
      labBadge.destroy();
    });

    this.start();
    window.__GAME__.boss = (seed: number, level: number): void => {
      this.seed = seed >>> 0;
      this.level = Math.max(1, Math.floor(level));
      this.start();
    };
    window.__GAME__.ready = true;
  }

  /** Новый бой с боссом текущего сида и уровня. Тот же объект tuning: правки панели переживают перезапуск */
  private start(): void {
    this.spec = generateBoss(this.seed, this.level, this.prev, this.tuning.boss);
    this.diff = settings().difficulty;
    this.world = createWorld({
      seed: this.seed,
      arena: this.arena,
      tuning: this.tuning,
      playerX: START_X,
      playerY: START_Y,
      difficulty: DIFFICULTY[this.diff],
    });
    const p = this.world.player;
    p.ammo.shells = this.tuning.weapons.shotgun.maxAmmo;
    p.ammo.uzi = this.tuning.weapons.uzi.maxAmmo;
    p.weapon = 'shotgun';
    spawnBoss(this.world, this.spec, BOSS_X, BOSS_Y);
    this.view.reset();
    this.bossView.reset();
    this.view.onEvents(this.world);
    this.bossView.onEvents(this.world);
    this.acc = 0;
    this.deadTimer = 0;
    this.wonTimer = 0;
    this.plate.hidden = true;
    this.rig.resetCamera(START_X, START_Y);

    const s = this.spec;
    this.bar.setName(null);
    this.bar.setSubtitle(
      [
        t(`boss.chassis.${s.chassis}`),
        s.weapons.map((w) => t(`boss.weapon.${w}`)).join(' + '),
        t(`boss.mod.${s.mod ?? 'none'}`),
        t('boss.level', { level: s.level }),
      ].join(' · '),
    );
    const m = window.__metrics;
    m.bossSeed = this.seed;
    m.bossSpec = `${s.chassis}/${s.weapons.join('+')}/${s.mod ?? 'none'}/L${s.level}`;
  }

  /** Следующий босс: новый сид, шасси и основное оружие не как у прошлого */
  private next(): void {
    this.prev = this.spec;
    this.seed = (this.seed + 1) >>> 0;
    this.start();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    const p = this.world.player;
    switch (e.code) {
      case 'KeyB':
        this.next();
        break;
      case 'BracketLeft':
        this.level = Math.max(1, this.level - 1);
        this.start();
        break;
      case 'BracketRight':
        this.level++;
        this.start();
        break;
      case 'KeyH':
        if (!p.alive) break;
        p.hp = p.maxHp;
        p.ammo.shells = this.tuning.weapons.shotgun.maxAmmo;
        p.ammo.uzi = this.tuning.weapons.uzi.maxAmmo;
        break;
      case 'KeyR':
        this.start();
        break;
      case 'Tab':
      case 'F1':
        this.help.hidden = !this.help.hidden;
        e.preventDefault();
        break;
    }
  }

  private showPlate(cls: string, text: string): void {
    this.plate.className = `plate ${cls}`;
    this.plate.textContent = text;
    this.plate.hidden = false;
  }

  update(_time: number, deltaMs: number): void {
    if (this.pauseGate()) return;
    // замедление после смерти игрока или босса — во view, числа в feel.json
    const dt = this.view.slow(Math.min(deltaMs / 1000, 0.25)) * settings().speed;
    const w = this.world;
    this.rig.readAim(w);

    // хит-стоп: симуляция замирает, картинка и тряска — нет
    if (this.view.hitStop > 0) this.view.hitStop -= dt;
    else {
      this.acc += dt;
      while (this.acc >= STEP) {
        this.acc -= STEP;
        step(w, this.rig.readInput(w), STEP);
        this.view.onEvents(w);
        this.bossView.onEvents(w);
        for (const e of w.events)
          if (e.type === 'bossDied' && e.final) {
            this.wonTimer = 1e-6;
            this.showPlate('boss-down', t('boss.down'));
            logEvent('bossDied');
            window.__metrics.completed = true;
          }
        if (this.view.hitStop > 0) {
          this.acc = 0;
          break;
        }
      }
    }

    if (!w.player.alive) {
      if (this.deadTimer === 0) {
        this.showPlate('gym-dead', t('gym.dead'));
        logEvent('playerDied');
      }
      this.deadTimer += dt;
      if (this.deadTimer >= DEAD_TIME) this.start();
    } else if (this.wonTimer > 0) {
      this.wonTimer += dt;
      if (this.wonTimer >= NEXT_TIME) this.next();
    }

    this.view.render(w, dt);
    this.bossView.render(w, dt);
    this.rig.updateCamera(w, this.view, dt);
    this.dark.setPosition(w.player.x, w.player.y);
    this.bar.update(w);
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
      level: this.level,
      wave: 1,
      waves: 1,
      exitSeconds: null,
    });
    const m = window.__metrics;
    m.playerHp = p.hp;
    m.bossHp = w.bosses.reduce((n, b) => n + b.hp, 0);
    m.bosses = w.bosses.length;
    m.bossState = w.bosses[0]?.state ?? 'none';
    m.zombies = w.zombies.length;
  }
}
