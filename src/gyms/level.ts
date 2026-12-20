import { half } from '../view/art';
import * as Phaser from 'phaser';
import { playMusic, playSound, stopMusic } from '../core/audio';
import { CELL, COLOR, STEP, ZOOM } from '../core/config';
import { getLang, t } from '../core/i18n';
import { consumePressed } from '../core/input';
import { logEvent } from '../core/metrics';
import { readParams } from '../core/params';
import { finishArena } from '../core/runResults';
import { bindLab, labRunStart } from '../core/lab';
import { markDebugRun } from '../core/runGuard';
import { settings } from '../core/settings';
import levelJson from '../data/tuning/level.json';
import { peekWorld, routeTo } from '../debug/botPeek';
import { generateLevel } from '../systems/arenaGen';
import { CARGO, cargoIntact, cargoPct, deliveryPay } from '../systems/cargo';
import type { Archetype, LevelPlan } from '../systems/arenaGen';
import { acceptDeal, applyDeals, createOffer, loadDealsTuning, offerInRange } from '../systems/deals';
import { DIFFICULTY, type DifficultyId } from '../systems/difficulty';
import type { DealOffer, DealsTuning } from '../systems/deals';
import { createRun, loadRunTuning, nextLevel, stepRun } from '../systems/run';
import { STREAK } from '../systems/streak';
import { cargoName } from '../systems/storyGen';
import type { Run, RunEvent, RunTuning } from '../systems/run';
import { createDirector, levelSpeedMul, loadWavesTuning, stepDirector } from '../systems/waves';
import type { WaveDirector, WavesTuning } from '../systems/waves';
import { createWorld, isSolidCell, loadTuning, setSolid, spawnCrate, spawnPickup, step } from '../systems/world';
import type { Player, Tuning, World } from '../systems/world';
import { createPause, type PauseInfo } from '../ui/pause';
import { createDealPlate } from '../ui/dealPlate';
import type { DealPlate } from '../ui/dealPlate';
import { createHud } from '../ui/hud';
import type { Hud } from '../ui/hud';
import { createGoalPlate } from '../ui/cityPlates';
import { createLabBadge, createLabFloat } from '../ui/lab';
import { createRunPlates } from '../ui/runPlates';
import type { RunPlates } from '../ui/runPlates';
import { drawArena } from '../view/arenaView';
import { CargoPop } from '../view/cargoView';
import type { Marking } from '../view/arenaView';
import { LightView, light } from '../view/lightView';
import { buildTextures } from '../view/sprites';
import { vhsGlitch } from '../view/vhs';
import { SlimeView } from '../view/slimeView';
import { WorldView } from '../view/worldView';
import { PlayerRig } from './rig';

const ADD = Phaser.BlendModes.ADD;
/** отладочные расстановки вокруг старта, в клетках: первые 4 ящика достаются монтировкой с места */
const CRATE_SPOTS = [
  [2, 0],
  [-2, 0],
  [0, 2],
  [0, -2],
  [3, 2],
  [3, -2],
  [-3, 2],
  [-3, -2],
  [4, 0],
  [-4, 0],
  [0, 4],
  [0, -4],
];
const DEAL_SPOTS = [
  [2, 0],
  [-2, 0],
  [0, -2],
  [0, 2],
  [2, -2],
  [-2, -2],
  [2, 2],
  [-2, 2],
];
const DEBUG_CRATES = 6;
/** погасший автомат: сделка взята или предлагать нечего */
const DEAL_OFF_TINT = 0x555555;

// Полный уровень M03/M05/M06: арена из сида, три волны, приёмка на 10 с: сдать груз или везти дальше за ×2. Запуск: ?gym=level
// Отладка кадров: &cargo=87 — сохранность груза с начала, &stake=4200 — к оплате с начала (с &state=bank — плашка сдачи)
export class LevelScene extends Phaser.Scene {
  private readonly L = structuredClone(levelJson);
  private tuning!: Tuning;
  private wavesT!: WavesTuning;
  private runT!: RunTuning;
  private dealsT!: DealsTuning;
  private world!: World;
  private dir!: WaveDirector;
  private run!: Run;
  private plan!: LevelPlan;
  private view!: WorldView;
  private slime!: SlimeView;
  private rig!: PlayerRig;
  private pop!: CargoPop;
  /** что везём в этом забеге: из банка грузов по сиду */
  private cargo = '';
  /** отладка &cargo= / &stake=: сохранность (доля) и к оплате с начала забега */
  private debugCargo: { cargo: number | null; stake: number | null } = { cargo: null, stake: null };
  private hud!: Hud;
  private plates!: RunPlates;
  private dealPlate!: DealPlate;
  /** автомат текущего уровня; null — на уровне его нет */
  private offer: DealOffer | null = null;
  private dealImg: Phaser.GameObjects.Image | null = null;
  private dealHalo!: Phaser.GameObjects.Image;
  /** ?state=crates: ящики у старта и никаких волн */
  private cratesGym = false;
  /** ?state=deal: автомат у старта на каждом уровне */
  private dealGym = false;
  private help!: HTMLDivElement;
  private light!: LightView;
  private exitHalo!: Phaser.GameObjects.Image;
  private exitArrow!: Phaser.GameObjects.Graphics;
  private exitCells: Phaser.GameObjects.Rectangle[] = [];
  private goal!: ReturnType<typeof createGoalPlate>;
  /** всё, что нарисовано для текущего уровня и сносится при смене */
  private levelObjs: Phaser.GameObjects.GameObject[] = [];
  private readonly events_: RunEvent[] = [];
  private seed = 1;
  private seedFixed = false;
  private startLevel = 1;
  private acc = 0;
  /** груз сдан: симуляция стоит до нового забега */
  private frozen = false;
  /** с до показа акта о смерти; <0 — не ждём */
  private deadDelay = -1;
  private deadInfo = { level: 1, kills: 0, lost: 0, name: '' };
  /** отладочные клавиши L / K: только в dev и в тестовой сцене ?gym=level, не в игре из меню */
  private debug = false;
  /** сложность текущего уровня: выбор в настройках действует со следующего */
  private diff: DifficultyId = 'normal';

  constructor() {
    super('level');
  }

  create(): void {
    buildTextures(this);
    const params = readParams(location.search, navigator.language);
    const q = new URLSearchParams(location.search);
    this.seed = params.seed;
    this.seedFixed = q.has('seed');
    this.startLevel = params.level;
    this.debug = import.meta.env.DEV || params.gym !== null;
    this.cratesGym = params.state === 'crates';
    this.dealGym = params.state === 'deal';
    if (this.dealGym) this.startLevel = Math.max(3, this.startLevel);
    if (this.debug) {
      const num = (k: string): number | null =>
        q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null;
      const c = num('cargo');
      this.debugCargo = { cargo: c === null ? null : Math.max(0, Math.min(100, c)) / 100, stake: num('stake') };
    }
    this.dealsT = loadDealsTuning();
    this.tuning = loadTuning();
    this.wavesT = loadWavesTuning();
    this.runT = loadRunTuning();

    this.view = new WorldView(this);
    this.slime = new SlimeView(this, this.view);
    this.rig = new PlayerRig(this);
    this.pop = new CargoPop(this);
    this.light = new LightView(this);
    this.exitHalo = this.add.image(0, 0, 'halo-pink').setBlendMode(ADD).setDepth(3).setVisible(false);
    this.dealHalo = this.add.image(0, 0, 'halo-pink').setBlendMode(ADD).setDepth(2).setVisible(false);
    this.exitArrow = this.add
      .graphics()
      .fillStyle(COLOR.loot)
      .fillTriangle(-5, -3.5, 8, 0, -5, 3.5)
      .setDepth(14)
      .setVisible(false);
    this.cameras.main.setZoom(ZOOM);

    this.hud = createHud();
    this.view.onDryFire = (w): void => this.hud.dryFire(w);
    const pause = createPause({
      info: () => this.pauseInfo(),
      restart: () => this.restartRun(),
      // в меню — перезагрузкой: брошенный забег в рекорды не идёт
      menu: () => location.assign(location.pathname),
    });
    this.pauseGate = pause.gate;
    this.plates = createRunPlates();
    this.goal = createGoalPlate();
    this.dealPlate = createDealPlate();
    this.help = document.createElement('div');
    this.help.className = 'plate gym-help';
    this.help.innerHTML =
      `<b>${t('level.help.title')}</b>` +
      ['move', 'goal', ...(this.debug ? ['debug'] : [])]
        .map((k) => `<div>${t(`level.help.${k}`, { back: CARGO.backMul })}</div>`)
        .join('');
    document.getElementById('ui')!.append(this.help);
    this.help.hidden = this.cratesGym || this.dealGym;
    // лаборатория: сохранённые и подкрученные числа ложатся в живые объекты сцены; F2 — она же поверх игры
    const unbindLab = bindLab({ ...this.tuning, deals: this.dealsT, waves: this.wavesT, run: this.runT, level: this.L });
    const labFloat = createLabFloat();
    const labBadge = createLabBadge('hud');
    document.getElementById('ui')!.append(labBadge.el);

    const onKey = (e: KeyboardEvent): void => this.onKey(e);
    window.addEventListener('keydown', onKey);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('keydown', onKey);
      this.hud.destroy();
      pause.destroy();
      this.plates.destroy();
      this.goal.destroy();
      this.dealPlate.destroy();
      this.help.remove();
      unbindLab();
      labFloat.destroy();
      labBadge.destroy();
      stopMusic();
    });

    // сам трек стартует после первого ввода: автоплей браузера разблокирует core/audio
    playMusic('main', { volume: this.L.musicVolume });
    this.startRun();
    // пресеты для кадров: exit — открытый выход, bank — игрок уже в нём, dead — акт о смерти
    if (params.state === 'exit') this.forceExit(2.5 * CELL);
    else if (params.state === 'bank') this.forceExit(0);
    else if (params.state === 'dead') this.world.player.alive = false;
    // браузерный бот tools/play-bot.mjs: только смотрит, играет настоящими клавишами и мышью
    if (this.debug || q.has('bot')) {
      window.__GAME__.peek = (): Record<string, unknown> => this.peek();
      window.__GAME__.route = (x: number, y: number, steps?: number): ReturnType<typeof routeTo> =>
        routeTo(this.world, x, y, steps);
    }
    window.__GAME__.ready = true;
  }

  /** Снимок для бота: мир вокруг игрока, забег, выход */
  private peek(): Record<string, unknown> {
    const run = this.run;
    return {
      ...peekWorld(this, this.world),
      scene: 'level',
      phase: run.phase,
      level: run.level,
      mult: run.mult,
      atStake: run.atStake,
      banked: run.banked,
      kills: run.kills,
      runTime: run.time,
      exitTimer: run.exitTimer,
      cargo: cargoPct(run.cargo),
      exit: { x: this.plan.exit.x, y: this.plan.exit.y, r: this.plan.exit.r },
      wave: this.dir.wave,
      waves: this.dir.waves,
      ui: { banked: this.frozen, dead: run.phase === 'dead' && this.deadDelay < 0 },
    };
  }

  /** R и «Заново» на паузе: новый забег с новым сидом (если сид не задан в адресе) */
  private restartRun(): void {
    if (!this.seedFixed) this.seed = (Date.now() & 0xffffffff) >>> 0;
    this.startRun();
  }

  /** Тот же объект tuning: числа лаборатории переживают перезапуск */
  private startRun(): void {
    // рекорды снова пишутся, только если в лаборатории ничего не изменено
    labRunStart();
    this.run = createRun(this.runT);
    for (let i = 1; i < this.startLevel; i++) nextLevel(this.run);
    this.cargo = cargoName(this.seed, getLang());
    if (this.debugCargo.cargo !== null) this.run.cargo = this.debugCargo.cargo;
    if (this.debugCargo.stake !== null) this.run.atStake = this.debugCargo.stake;
    this.frozen = false;
    this.deadDelay = -1;
    this.plates.hide();
    this.buildLevel(this.run.level, undefined, null);
    this.showLevelBanner();
    logEvent(`run:start:${this.seed}`);
  }

  private showLevelBanner(): void {
    this.plates.banner(t('level.banner', { level: this.run.level, mult: this.run.mult }), this.L.bannerSeconds);
  }

  /** Арена, мир и директор волн для уровня; здоровье, патроны и оружие переезжают из carry */
  private buildLevel(level: number, prev: Archetype | undefined, carry: Player | null): void {
    for (const o of this.levelObjs) o.destroy();
    const plan = generateLevel(this.seed, level, prev);
    this.plan = plan;
    const arena = plan.arena;
    const markings: Marking[] = plan.markings.map((m) =>
      m.type === 'text' ? { ...m, text: t(m.text), size: this.L.floorTextSize } : m,
    );
    const objs = drawArena(this, arena, markings);

    this.exitCells = plan.exit.cells.map((c) =>
      this.add
        .rectangle(c.cx * CELL, c.cy * CELL, CELL, CELL, COLOR.loot)
        .setOrigin(0)
        .setDepth(3)
        .setVisible(false),
    );
    objs.push(...this.exitCells);
    this.levelObjs = objs;
    this.exitHalo.setPosition(plan.exit.x, plan.exit.y).setVisible(false);
    this.exitArrow.setVisible(false);

    this.diff = settings().difficulty;
    const w = createWorld({
      seed: (this.seed ^ Math.imul(level, 0x9e3779b1)) >>> 0,
      arena,
      tuning: this.tuning,
      playerX: plan.playerStart.x,
      playerY: plan.playerStart.y,
      difficulty: DIFFICULTY[this.diff],
    });
    w.zombieSpeedMul = levelSpeedMul(level, this.wavesT);
    for (const p of plan.pickups) spawnPickup(w, p.kind, p.x, p.y);
    for (const c of plan.crates) spawnCrate(w, c.x, c.y);
    const start = plan.playerStart;
    if (this.cratesGym) {
      let left = DEBUG_CRATES;
      for (const [dx, dy] of CRATE_SPOTS)
        if (left > 0 && spawnCrate(w, start.x + dx * CELL, start.y + dy * CELL)) left--;
    }

    // автомат — тело: клетка под ним непроходима; сделка выбрана по сиду, без повтора взятых
    let dealAt = plan.deal;
    if (this.dealGym) {
      const spot = DEAL_SPOTS.find(
        ([dx, dy]) => !isSolidCell(arena, Math.floor(start.x / CELL) + dx, Math.floor(start.y / CELL) + dy),
      );
      if (spot) dealAt = { x: start.x + spot[0] * CELL, y: start.y + spot[1] * CELL };
    }
    this.offer = null;
    this.dealImg = null;
    this.dealHalo.setVisible(false);
    this.dealPlate.set(null);
    if (dealAt) {
      setSolid(arena, Math.floor(dealAt.x / CELL), Math.floor(dealAt.y / CELL));
      this.offer = createOffer(dealAt, this.seed, level, this.run.deals, this.dealsT);
      this.dealImg = half(this.add.image(dealAt.x, dealAt.y + CELL / 2, 'deal'))
        .setOrigin(0.5, 1)
        .setDepth(3);
      objs.push(this.dealImg);
      this.dealHalo.setPosition(dealAt.x, dealAt.y);
      if (this.offer.id === null) this.dealImg.setTint(DEAL_OFF_TINT);
    }
    applyDeals(w.mods, this.run.deals, this.dealsT);
    if (carry) {
      w.player.hp = carry.hp;
      w.player.ammo.shells = carry.ammo.shells;
      w.player.ammo.uzi = carry.ammo.uzi;
      w.player.weapon = carry.weapon;
    }
    this.world = w;
    this.dir = createDirector(w, level, this.wavesT);

    this.view.reset();
    this.light.reset();
    this.slime.reset();
    this.pop.reset();
    this.acc = 0;
    this.rig.resetCamera(w.player.x, w.player.y);
    this.cameras.main.setBounds(-CELL * 4, -CELL * 3, arena.w * CELL + CELL * 8, arena.h * CELL + CELL * 6);
    logEvent(`level:${level}:${plan.archetype}`);
  }

  /** Выход закрылся (или L): следующая арена, множитель растёт, здоровье и патроны переносятся */
  private advance(): void {
    this.buildLevel(this.run.level + 1, this.plan.archetype, this.world.player);
    nextLevel(this.run);
    this.showLevelBanner();
    playSound('waveStart');
  }

  /** Сразу открытый выход, игрок стоит в d px перед ним (для кадра и проверки) */
  private forceExit(d: number): void {
    const e = this.plan.exit;
    const p = this.world.player;
    p.x = e.x + (e.side === 'left' ? d : e.side === 'right' ? -d : 0);
    p.y = e.y + (e.side === 'top' ? d : e.side === 'bottom' ? -d : 0);
    this.rig.resetCamera(p.x, p.y);
    this.dir.wave = this.dir.waves;
    this.dir.phase = 'done';
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    switch (e.code) {
      case 'KeyR':
        this.restartRun();
        break;
      case 'KeyM':
        // в меню — перезагрузкой: профиль и рекорды к этому моменту сохранены
        if (this.frozen || (this.run.phase === 'dead' && this.deadDelay < 0)) location.assign(location.pathname);
        break;
      // отладочные клавиши: забег после них в рекорды не идёт (src/core/runGuard.ts)
      case 'KeyL':
        if (this.debug && (this.run.phase === 'fighting' || this.run.phase === 'exitOpen')) {
          markDebugRun();
          this.advance();
        }
        break;
      case 'KeyK':
        if (this.debug) {
          markDebugRun();
          this.world.zombies.length = 0;
        }
        break;
      case 'KeyG':
        if (import.meta.env.DEV) {
          markDebugRun();
          this.debugCrate();
        }
        break;
      case 'Tab':
      case 'F1':
        this.help.hidden = !this.help.hidden;
        e.preventDefault();
        break;
    }
  }

  private pauseGate: () => boolean = () => false;

  /** Сводка для паузы: уровень и волна, к оплате (или доставлено), сохранность груза, убийства, время, сделки */
  private pauseInfo(): PauseInfo {
    const run = this.run;
    const wave = t('hud.levelWave', { level: run.level, wave: Math.max(1, this.dir.wave), waves: this.dir.waves });
    return {
      where: `${t('menu.mode.arena')} · ${wave} · ×${run.mult}`,
      stats: [
        run.phase === 'banked'
          ? { label: t('pause.stat.banked'), value: run.banked }
          : { label: t('hud.atStake'), value: run.atStake },
        { label: t('pause.stat.cargo'), value: cargoPct(run.cargo) },
        { label: t('pause.stat.kills'), value: run.kills },
        { label: t('pause.stat.time'), value: run.time, kind: 'time' },
      ],
      chips: [{ label: t('hud.deals'), items: run.deals.map((id) => ({ name: t(`deal.${id}.name`) })) }],
      difficulty: this.diff,
      next: 'level',
    };
  }

  /** Ящик в двух-трёх клетках по направлению прицела */
  private debugCrate(): void {
    const p = this.world.player;
    for (const d of [2, 3, 4])
      if (spawnCrate(this.world, p.x + Math.cos(p.angle) * d * CELL, p.y + Math.sin(p.angle) * d * CELL)) return;
  }

  /** E у автомата: сделка уходит в забег, автомат гаснет */
  private takeDeal(): void {
    const o = this.offer;
    const p = this.world.player;
    if (!o || !p.alive || !offerInRange(o, p, this.dealsT) || !acceptDeal(o, this.run.deals)) return;
    applyDeals(this.world.mods, this.run.deals, this.dealsT);
    playSound('dealAccept');
    this.dealPlate.stamp(this.L.dealStampSeconds);
    this.dealImg?.setTint(DEAL_OFF_TINT);
    this.view.trauma = Math.min(1, this.view.trauma + 0.35);
    logEvent(`deal:${o.id}`);
  }

  /** Плашка видна, пока игрок в радиусе автомата; розовое свечение — пока сделку можно взять */
  private updateDeal(): void {
    const o = this.offer;
    const p = this.world.player;
    const live = o !== null && o.id !== null && !o.taken;
    const near = live && p.alive && !this.frozen && offerInRange(o, p, this.dealsT);
    this.dealPlate.set(near ? o.id : null);
    const pulse = 0.75 + 0.25 * Math.sin(this.run.time * Math.PI * 2 * this.L.exitGlow.pulseHz);
    this.dealHalo
      .setVisible(live)
      .setScale(near ? 1.5 : 1.1)
      .setAlpha(0.7 * pulse);
  }

  update(_time: number, deltaMs: number): void {
    if (this.pauseGate()) return;
    // замедление после смерти игрока или босса — во view, числа в feel.json
    const dt = this.view.slow(Math.min(deltaMs / 1000, 0.25)) * settings().speed;
    this.rig.readAim(this.world);

    // хит-стоп: симуляция замирает, картинка и тряска — нет
    if (this.view.hitStop > 0) this.view.hitStop -= dt;
    else if (!this.frozen) {
      this.acc += dt;
      while (this.acc >= STEP) {
        this.acc -= STEP;
        const w = this.world;
        // нажатие съедается каждый шаг: E вдали от автомата не должно сработать позже
        const use = consumePressed('use');
        // слой сделок пересчитывается из данных: ползунки панели действуют сразу
        applyDeals(w.mods, this.run.deals, this.dealsT);
        step(w, this.rig.readInput(w), STEP);
        this.view.onEvents(w);
        this.light.onEvents(w);
        this.slime.onEvents(w);
        if (use) this.takeDeal();
        this.events_.length = 0;
        if (!this.cratesGym) stepDirector(this.dir, w, STEP, this.events_);
        stepRun(this.run, w, this.dir, this.plan.exit, STEP, this.events_);
        // уровень сменился или забег кончился — остаток шагов этого кадра не доигрываем
        if (this.onRunEvents() || this.view.hitStop > 0) {
          this.acc = 0;
          break;
        }
      }
    }

    if (this.deadDelay >= 0) {
      this.deadDelay -= dt;
      if (this.deadDelay < 0) this.plates.showDead(this.deadInfo);
    }

    const w = this.world;
    this.view.render(w, dt);
    this.slime.render(w, dt);
    this.pop.update(dt);
    this.rig.updateCamera(w, this.view, dt);
    this.updateLight(dt);
    this.updateExit();
    this.updateDeal();
    this.updateHud();
  }

  /** true — мир подменён или остановлен */
  private onRunEvents(): boolean {
    let stop = false;
    for (const e of this.events_) {
      if (e.type !== 'scored' && e.type !== 'exitTick') logEvent(`run:${e.type}`);
      switch (e.type) {
        case 'waveStart':
          this.help.hidden = true;
          playSound('waveStart');
          this.plates.banner(t('level.wave', { wave: e.wave, waves: e.waves }), this.L.waveBannerSeconds);
          break;
        case 'exitOpened':
          playSound('exitOpen');
          vhsGlitch(this.L.glitchMs, this.L.glitchShiftPx);
          this.view.trauma = Math.min(1, this.view.trauma + 0.4);
          break;
        case 'exitTick':
          playSound('exitTick');
          break;
        case 'exitClosed':
          this.advance();
          stop = true;
          break;
        case 'cargoHit':
          this.hud.dent(e.back);
          if (e.back) {
            // удар в спину: хруст над рюкзаком — видно и слышно, что мнётся груз, а не только здоровье
            const p = this.world.player;
            this.pop.pop(p.x, p.y, p.angle);
            playSound('crateHit', { volume: 0.8 });
          }
          break;
        case 'banked': {
          playSound('bankScore');
          const scores = finishArena({ kills: this.run.kills, level: e.level, score: e.score });
          this.plates.showBanked({
            level: e.level,
            kills: this.run.kills,
            pay: {
              name: this.cargo,
              stake: e.stake,
              cargo: e.cargo,
              premium: e.premium ? CARGO.intactMul : null,
              pay: e.score,
            },
            scores,
            shown: this.L.scoresShown,
          });
          this.frozen = true;
          stop = true;
          break;
        }
        case 'died':
          vhsGlitch(this.L.glitchMs, this.L.glitchShiftPx);
          this.deadInfo = { level: e.level, kills: this.run.kills, lost: e.lost, name: this.cargo };
          finishArena({ kills: this.run.kills, level: e.level, score: 0 });
          this.deadDelay = this.L.deadPlateDelay;
          break;
      }
    }
    return stop;
  }

  /** Свет арены: открытый выход и живой автомат прорезают темноту */
  private updateLight(dt: number): void {
    const e = this.plan.exit;
    if (this.run.phase === 'exitOpen') this.light.spot(e.x, e.y, light.exit.radius, light.exit.strength);
    const o = this.offer;
    if (o && o.id !== null && !o.taken) this.light.spot(o.x, o.y, light.deal.radius, light.deal.strength);
    this.light.render(this.world, light.ambient.arena, dt);
  }

  /** Открытый выход светится розовым и пульсирует; стрелка у игрока показывает, куда бежать */
  private updateExit(): void {
    const open = this.run.phase === 'exitOpen';
    const G = this.L.exitGlow;
    const pulse = 0.75 + 0.25 * Math.sin(this.run.time * Math.PI * 2 * G.pulseHz);
    this.exitHalo
      .setVisible(open)
      .setScale(G.scale * (0.9 + 0.1 * pulse))
      .setAlpha(G.alpha * pulse);
    // закрытая приёмка видна тускло: понятно, куда потом нести груз
    for (const c of this.exitCells) c.setVisible(true).setAlpha(open ? pulse : 0.22);

    const p = this.world.player;
    const e = this.plan.exit;
    const dist = Math.hypot(e.x - p.x, e.y - p.y);
    const A = this.L.exitArrow;
    const show = open && dist > A.hideWithin;
    this.exitArrow.setVisible(show);
    if (show) {
      const a = Math.atan2(e.y - p.y, e.x - p.x);
      this.exitArrow
        .setPosition(p.x + Math.cos(a) * A.radius, p.y + Math.sin(a) * A.radius)
        .setRotation(a)
        .setAlpha(pulse);
    }
  }

  private updateHud(): void {
    const w = this.world;
    const p = w.player;
    const run = this.run;
    const open = run.phase === 'exitOpen' && run.exitTimer > 0;
    this.hud.update({
      hp: p.hp,
      maxHp: p.maxHp,
      weapon: p.weapon,
      shells: p.ammo.shells,
      uzi: p.ammo.uzi,
      stamina: p.stamina / this.world.tuning.weapons.crowbar.stamina,
      score: run.phase === 'banked' ? run.banked : run.atStake,
      scoreLabel: run.phase === 'banked' ? t('pay.total') : undefined,
      mult: run.mult,
      level: run.level,
      wave: Math.max(1, this.dir.wave),
      waves: this.dir.waves,
      exitSeconds: open ? run.exitTimer : null,
      pay: deliveryPay(run.atStake, run.cargo),
      cargo: { pct: cargoPct(run.cargo), intact: cargoIntact(run.cargo), name: this.cargo },
      deals: run.deals,
      streak: { mult: run.streak.mult, left: run.streak.timer / STREAK.window },
    });
    this.plates.countdown(open ? Math.ceil(run.exitTimer - 1e-6) : null);
    // задача с шагами: волны → приёмка → сдать груз
    const steps = [t('goal.step.waves'), t('goal.step.dropoff'), t('goal.step.pay')];
    const ex = this.plan.exit;
    const near = Math.hypot(ex.x - p.x, ex.y - p.y) < 3 * CELL;
    if (!p.alive || run.phase === 'banked') this.goal.set(null);
    else if (open) this.goal.set(null); // отсчёт и плашка приёмки уже на экране
    else if (near) this.goal.set(t('goal.arena.closed', { wave: Math.max(1, this.dir.wave), waves: this.dir.waves }), steps, 0);
    else this.goal.set(t('goal.arena.waves', { wave: Math.max(1, this.dir.wave), waves: this.dir.waves }), steps, 0);
    const m = window.__metrics;
    m.level = run.level;
    m.wave = this.dir.wave;
    m.phase = run.phase;
    m.atStake = run.atStake;
    m.banked = run.banked;
    m.cargo = cargoPct(run.cargo);
    m.kills = run.kills;
    m.streak = run.streak.mult;
    m.playerHp = p.hp;
    m.zombies = w.zombies.length;
    m.archetype = this.plan.archetype;
    m.crates = w.crates.length;
    m.deals = run.deals.join(',');
    m.offer = this.offer?.id ?? null;
    if (run.kills > 0 && !m.completed) m.completed = true;
  }
}
