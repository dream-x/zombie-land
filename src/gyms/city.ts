import { half } from '../view/art';
import * as Phaser from 'phaser';
import { playMusic, playSound, stopMusic } from '../core/audio';
import { CELL, STEP, ZOOM } from '../core/config';
import { getLang, t } from '../core/i18n';
import { consumePressed } from '../core/input';
import { logEvent } from '../core/metrics';
import { readParams } from '../core/params';
import { bindLab, labRunStart } from '../core/lab';
import { isDebugRun, markDebugRun } from '../core/runGuard';
import { settings } from '../core/settings';
import decoyJson from '../data/tuning/decoy.json';
import cityJson from '../data/tuning/city.json';
import levelJson from '../data/tuning/level.json';
import { cityMetrics } from '../debug/cityMetrics';
import { CityDebug } from '../debug/cityDebug';
import { peekWorld, routeTo } from '../debug/botPeek';
import { CARGO, cargoPct } from '../systems/cargo';
import {
  createCityRun,
  deliverCargo,
  doorSpot,
  enterCity,
  inHall,
  loadCityRunTuning,
  nextCity,
} from '../systems/cityRun';
import type { CityEvent, CityRun, CityRunTuning, CityStage } from '../systems/cityRun';
import { offerUpgrades, parseUpgrades, takeUpgrade, upgradeNumbers, UPGRADES } from '../systems/cityUpgrades';
import { dailyRoute, type DailyRoute } from '../systems/daily';
import type { Upgrades } from '../systems/cityUpgrades';
import { DIFFICULTY, type DifficultyId } from '../systems/difficulty';
import { stepCity } from '../systems/citySimulation';
import { loadDealsTuning, offerInRange } from '../systems/deals';
import type { DealOffer, DealsTuning } from '../systems/deals';
import { GOALS, type GoalKind, type WeatherKind } from '../systems/cityGen';
import { generateStory } from '../systems/storyGen';
import type { CityStory } from '../systems/storyGen';
import { loadWavesTuning } from '../systems/waves';
import type { WavesTuning } from '../systems/waves';
import { loadTuning } from '../systems/world';
import type { Tuning, World } from '../systems/world';
import { createBossBar } from '../ui/bossBar';
import type { BossBar } from '../ui/bossBar';
import { contractTitle } from '../ui/contractSlip';
import { createCityPlates } from '../ui/cityPlates';
import type { CityPlates } from '../ui/cityPlates';
import { createDealPlate } from '../ui/dealPlate';
import type { DealPlate } from '../ui/dealPlate';
import { createDecoyButton } from '../ui/decoyButton';
import { createHud } from '../ui/hud';
import { createLabBadge, createLabFloat } from '../ui/lab';
import type { Hud } from '../ui/hud';
import { cityPauseInfo, renderCityHud } from '../ui/cityHud';
import { presentPoi } from '../ui/poiFeedback';
import { createPause } from '../ui/pause';
import { createUpgradePlate } from '../ui/upgradePlate';
import type { UpgradePlate } from '../ui/upgradePlate';
import { BossView } from '../view/bossView';
import { CargoPop } from '../view/cargoView';
import { DecoyView } from '../view/decoyView';
import { CityView } from '../view/cityView';
import { LightView, cityLights, streetLamps } from '../view/lightView';
import { PoiView } from '../view/poiView';
import { SalvageView } from '../view/salvageView';
import { SlimeView } from '../view/slimeView';
import { buildTextures } from '../view/sprites';
import { vhsGlitch } from '../view/vhs';
import { WeatherView } from '../view/weatherView';
import { WorldView } from '../view/worldView';
import { CityDispatch } from './cityDispatch';
import { PlayerRig } from './rig';

const ADD = Phaser.BlendModes.ADD;
/** погасший автомат: сделка взята или предлагать нечего */
const DEAL_OFF_TINT = 0x555555;

// Режим «Города» (M11–M13): маршрут доставки. Накладная → карта города → цель (ключ…) → дверь → получатель-босс →
// «груз вручён, распишитесь» → следующий адрес. Груз каждого города свой: удары мнут его, оплата × сохранность.
// Запуск: ?gym=city&seed=N&level=L[&state=key|door|boss|clear|dead]; кадры: &cargo=87 — сохранность, &stake=1200 — к оплате

export class CityScene extends Phaser.Scene {
  private readonly L = structuredClone(levelJson);
  private tuning!: Tuning;
  private wavesT!: WavesTuning;
  private dealsT!: DealsTuning;
  private cityT!: CityRunTuning;
  private run!: CityRun;
  private dispatch!: CityDispatch;
  private stage!: CityStage;
  private story!: CityStory;
  private prevCity: string | undefined;
  private view!: WorldView;
  private bossView!: BossView;
  private cityView!: CityView;
  private decoyView!: DecoyView;
  private salvage!: SalvageView;
  private decoyButton!: ReturnType<typeof createDecoyButton>;
  private poiView!: PoiView;
  private slime!: SlimeView;
  private rig!: PlayerRig;
  private pop!: CargoPop;
  /** отладка &cargo= / &stake=: сохранность (доля) и к оплате в первом городе */
  private debugCargo: { cargo: number | null; stake: number | null } = { cargo: null, stake: null };
  private hud!: Hud;
  private bar!: BossBar;
  private plates!: CityPlates;
  private dealPlate!: DealPlate;
  private upPlate!: UpgradePlate;
  /** предложенные улучшения: плакат выбора на экране; null — плаката нет */
  private upOffer: string[] | null = null;
  /** с до следующего города после выбора; <0 — не ждём */
  private upDelay = -1;
  /** отладка &ups=id:lvl,…: прокачка с начала похода */
  private debugUps: Upgrades = {};
  /** отладка &goal=: цель каждого города */
  private forceGoal: GoalKind | null = null;
  /** отладка &weather=: погода каждого города */
  private forceWeather: WeatherKind | null = null;
  private weatherView!: WeatherView;
  private help!: HTMLDivElement;
  private light!: LightView;
  private dealImgs: Phaser.GameObjects.Image[] = [];
  private dealHalos: Phaser.GameObjects.Image[] = [];
  private readonly events_: CityEvent[] = [];
  private seed = 1;
  private seedFixed = false;
  private startLevel = 1;
  /** отладочные клавиши T / K / L: только в dev и в тестовой сцене */
  private debug = false;
  private acc = 0;
  /** с до конца представления босса: симуляция стоит */
  private introLeft = 0;
  /** с до плаката итога после смерти босса; <0 — не ждём */
  private clearedDelay = -1;
  /** плакат итога на экране: ждём Enter */
  private clearedShown = false;
  /** с до акта о смерти; <0 — не ждём */
  private deadDelay = -1;
  /** квартал, о котором уже сказали плашкой */
  private district = -1;
  private sirenBeep = 0;
  private tools!: CityDebug;
  /** отладка __GAME__.shake(amount): тряска держится на этом уровне, поворот — на пределе */
  private forcedShake = 0;
  private stepMs = 0;
  private stepMsMax = 0;
  /** отладка &speed=N: время игры идёт в N раз быстрее (прогоны бота); только в тестовой сцене */
  private speed = 1;
  private pauseGate: () => boolean = () => false;
  /** сложность текущего города: выбор в настройках действует со следующего */
  private diff: DifficultyId = 'normal';

  private daily: DailyRoute | null;

  constructor(daily = false) {
    super('city');
    this.daily = daily ? dailyRoute() : null;
  }

  private get world(): World {
    return this.stage.world;
  }

  create(): void {
    buildTextures(this);
    const params = readParams(location.search, navigator.language);
    const q = new URLSearchParams(location.search);
    this.seed = this.daily?.seed ?? params.seed;
    this.seedFixed = !!this.daily || q.has('seed');
    this.startLevel = this.daily ? 1 : params.level;
    this.debug = import.meta.env.DEV || params.gym !== null;
    if (this.debug && !this.daily) {
      this.debugUps = parseUpgrades(q.get('ups'));
      this.forceGoal = GOALS.find((g) => g === q.get('goal')) ?? null;
      this.forceWeather = (cityJson.weather.kinds as WeatherKind[]).find((k) => k === q.get('weather')) ?? null;
      this.speed = Math.max(1, Math.min(8, Number(q.get('speed')) || 1));
      const num = (k: string): number | null =>
        q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null;
      const c = num('cargo');
      this.debugCargo = { cargo: c === null ? null : Math.max(0, Math.min(100, c)) / 100, stake: num('stake') };
    }
    this.tuning = loadTuning();
    this.wavesT = loadWavesTuning();
    this.dealsT = loadDealsTuning();
    this.cityT = loadCityRunTuning();

    this.cityView = new CityView(this);
    this.poiView = new PoiView(this);
    this.weatherView = new WeatherView(this);
    this.view = new WorldView(this);
    this.bossView = new BossView(this, this.view);
    this.slime = new SlimeView(this, this.view);
    this.rig = new PlayerRig(this);
    this.pop = new CargoPop(this);
    this.light = new LightView(this);
    this.cameras.main.setZoom(ZOOM);

    this.hud = createHud();
    this.decoyView = new DecoyView(this);
    this.salvage = new SalvageView(this);
    this.decoyButton = createDecoyButton();
    this.view.onDryFire = (w): void => this.hud.dryFire(w);
    this.bar = createBossBar();
    const pause = createPause({
      city: true,
      daily: !!this.daily,
      info: () => cityPauseInfo(this.run, this.story, this.diff, !!this.daily),
      restart: () => this.restartRun(),
      // в меню — перезагрузкой: брошенный поход в рекорды не идёт
      menu: () => location.assign(location.pathname),
    });
    this.pauseGate = pause.gate;
    this.plates = createCityPlates();
    this.dealPlate = createDealPlate();
    this.upPlate = createUpgradePlate();
    this.help = document.createElement('div');
    this.help.className = 'plate gym-help';
    this.help.innerHTML =
      `<b>${t('city.help.title')}</b>` +
      ['move', 'goal', 'decoy', ...(this.debug ? ['debug'] : [])]
        .map((k) => `<div>${t(`city.help.${k}`, { back: CARGO.backMul, n: decoyJson.rechargeKills })}</div>`)
        .join('');
    document.getElementById('ui')!.append(this.help);
    // лаборатория: сохранённые и подкрученные числа ложатся в живые объекты сцены; F2 — она же поверх игры
    const unbindLab = bindLab({ ...this.tuning, cityRun: this.cityT, waves: this.wavesT, deals: this.dealsT });
    const labFloat = createLabFloat();
    const labBadge = createLabBadge('hud');
    document.getElementById('ui')!.append(labBadge.el);

    const onKey = (e: KeyboardEvent): void => this.onKey(e);
    window.addEventListener('keydown', onKey);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('keydown', onKey);
      this.hud.destroy();
      this.decoyButton.destroy();
      this.bar.destroy();
      pause.destroy();
      this.plates.destroy();
      this.dealPlate.destroy();
      this.upPlate.destroy();
      this.help.remove();
      this.cityView.destroy();
      this.poiView.destroy();
      this.weatherView.destroy();
      this.light.destroy();
      unbindLab();
      labFloat.destroy();
      labBadge.destroy();
      stopMusic();
    });

    // сам трек стартует после первого ввода: автоплей браузера разблокирует core/audio
    playMusic('main', { volume: this.L.musicVolume });
    this.startRun();
    // пресеты для кадров и проверки: сразу у ключа, у двери с ключом, в зале, плакат итога, акт о смерти
    switch (this.daily ? null : params.state) {
      case 'key':
        this.begin();
        this.tools.jump('goal');
        break;
      case 'door':
        this.begin();
        this.tools.giveKey();
        this.tools.jump('door');
        break;
      case 'boss':
        this.begin();
        this.tools.giveKey();
        this.tools.fullAmmo();
        this.tools.jump('hall');
        break;
      case 'clear':
        // плакат вручения сразу: груз этого города (с &cargo= / &stake=) как будто уже у получателя
        this.begin();
        this.dispatch.delivered(deliverCargo(this.run));
        this.showCleared();
        break;
      case 'dead':
        this.begin();
        this.world.player.alive = false;
        break;
      case 'upgrade':
        // плакат прокачки сразу: как будто босс этого города уже побеждён
        this.begin();
        this.run.phase = 'cleared';
        this.run.cleared++;
        this.clearedShown = true;
        this.showUpgrades();
        break;
      case 'poi':
        // &poi=<вид>: старт рядом с местом интереса этого вида
        this.begin();
        this.tools.fullAmmo();
        this.tools.jumpToPoi(q.get('poi'));
        break;
    }
    // для захвата кадров: перенести игрока в квартал с этим номером
    if (this.debug) {
      window.__GAME__.district = (i: number): void => this.tools.jumpToDistrict(i);
      window.__GAME__.city = (): CityStage => this.stage;
      window.__GAME__.shake = (amount: number): void => void (this.forcedShake = Math.max(0, Math.min(1, amount)));
      window.__GAME__.run = (): CityRun => this.run;
      // следующая часть цели (для бота и кадров): как клавиша T, но без переноса
      window.__GAME__.goal = (): { x: number; y: number } => ({ ...this.tools.goalSpot() });
      window.__GAME__.poi = (kind: string | null): boolean => this.tools.jumpToPoi(kind);
      // фонари улиц этого города: для кадров света
      window.__GAME__.lamps = (): { x: number; y: number }[] => streetLamps(this.stage.plan);
      window.__GAME__.bot = (x: number | null, y = 0, ax?: number, ay?: number) => this.tools.setBot(x, y, ax, ay);
      window.__GAME__.botHit = (x: number, y: number) => this.tools.botHit(x, y);
    }
    // браузерный бот tools/play-bot.mjs: только смотрит, играет настоящими клавишами и мышью
    if (this.debug || q.has('bot')) {
      window.__GAME__.peek = (): Record<string, unknown> => this.peek();
      window.__GAME__.route = (x: number, y: number, steps?: number): ReturnType<typeof routeTo> =>
        routeTo(this.world, x, y, steps);
    }
    window.__GAME__.ready = true;
  }

  /** R после смерти и «Заново» на паузе: новый поход с новым сидом (если сид не задан в адресе) */
  private restartRun(): void {
    if (!this.seedFixed) this.seed = (Date.now() & 0xffffffff) >>> 0;
    this.startRun();
  }

  /** Новый поход. Тот же объект tuning: числа лаборатории переживают перезапуск */
  private startRun(): void {
    // рекорды снова пишутся, только если в лаборатории ничего не изменено
    labRunStart();
    if (this.daily) {
      this.daily = dailyRoute();
      this.seed = this.daily.seed;
    }
    this.run = createCityRun(this.seed, this.cityT, this.wavesT, this.startLevel);
    Object.assign(this.run.upgrades, this.debugUps);
    this.run.forceGoal = this.daily?.goal ?? this.forceGoal;
    this.run.forceWeather = this.daily?.weather ?? this.forceWeather;
    this.prevCity = undefined;
    this.buildCity(null);
    if (this.debugCargo.cargo !== null) this.run.cargo = this.debugCargo.cargo;
    if (this.debugCargo.stake !== null) this.run.stake = this.debugCargo.stake;
    logEvent(`city:start:${this.seed}`);
  }

  /** Город текущего номера: план, мир, сюжет, картинка; на экране — брифинг */
  private buildCity(carry: World['player'] | null): void {
    const run = this.run;
    this.diff = this.daily ? 'normal' : settings().difficulty;
    this.stage = enterCity(run, this.tuning, this.dealsT, carry, DIFFICULTY[this.diff]);
    const { plan, world, boss } = this.stage;
    // сид сюжета постоянный, level растёт: концовка называет настоящий следующий город
    this.story = generateStory(
      this.seed,
      run.level,
      getLang(),
      { chassis: boss.chassis, weapons: boss.weapons, mod: boss.mod },
      this.prevCity,
      plan.goal,
    );
    const story = this.story;
    const S = this.cityT.scene;
    // надпись у двери остаётся из словаря, шутки на улицах заменяются слухами этого города
    let rumor = 0;
    this.cityView.build(
      plan,
      (key) => (key.startsWith('floor.gag') && rumor < story.rumors.length ? story.rumors[rumor++] : t(key)),
      S.floorTextSize,
    );
    this.poiView.build(plan);
    this.weatherView.build(plan);
    this.light.setLamps(streetLamps(plan));
    this.light.reset();

    for (const o of [...this.dealImgs, ...this.dealHalos]) o.destroy();
    this.dealImgs = this.stage.offers.map((o) => {
      const img = half(this.add.image(o.x, o.y + CELL / 2, 'deal'))
        .setOrigin(0.5, 1)
        .setDepth(3);
      if (o.id === null) img.setTint(DEAL_OFF_TINT);
      return img;
    });
    this.dealHalos = this.stage.offers.map((o) =>
      this.add.image(o.x, o.y, 'halo-pink').setBlendMode(ADD).setDepth(2).setVisible(false),
    );
    this.dealPlate.set(null);

    this.view.reset();
    this.bossView.reset();
    this.slime.reset();
    this.pop.reset();
    this.decoyView.reset();
    this.salvage.reset();
    this.acc = 0;
    this.introLeft = 0;
    this.clearedDelay = this.deadDelay = -1;
    this.clearedShown = false;
    this.upOffer = null;
    this.upDelay = -1;
    this.upPlate.hide();
    this.tools = new CityDebug(run, this.stage, (x, y) => this.rig.resetCamera(x, y));
    this.district = -1;
    this.stepMs = this.stepMsMax = 0;
    this.rig.resetCamera(world.player.x, world.player.y);
    this.cameras.main.setBounds(-CELL * 4, -CELL * 3, plan.arena.w * CELL + CELL * 8, plan.arena.h * CELL + CELL * 6);
    this.bar.setName(story.bossIntro.name);
    this.bar.setSubtitle(story.bossIntro.title);
    this.plates.hide();
    this.plates.bossIntro(null);
    this.dispatch = new CityDispatch(run, plan, story.cityName, this.daily);
    this.plates.briefing({
      offers: this.dispatch.offers,
      daily: this.daily,
      chain: run.chain,
      level: run.level,
      city: story.cityName,
      title: story.briefing.title,
      waybill: story.waybill,
      // погода объявляется в брифинге: что изменится в правилах
      lines:
        plan.weather === 'clear' ? story.briefing.lines : [...story.briefing.lines, t(`city.weather.${plan.weather}`)],
      objective: story.objectiveKey,
    });
    this.help.hidden = false;
    logEvent(`city:${run.level}:${plan.arena.w}x${plan.arena.h}`);
  }

  /** Брифинг закрыт: город оживает */
  private begin(index?: number): void {
    if (this.run.phase !== 'briefing') return;
    for (const a of ['weapon1', 'weapon2', 'weapon3', 'use', 'decoy'] as const) consumePressed(a);
    this.dispatch.begin(index);
    this.plates.hide();
    this.help.hidden = true;
    playSound(this.run.contract ? 'dealAccept' : 'waveStart');
  }

  /** Плакат итога закрыт: курсы повышения квалификации; нечего предложить — сразу следующий город */
  private showUpgrades(): void {
    const run = this.run;
    const offer = offerUpgrades(run.seed, run.level, run.upgrades);
    if (!offer.length) {
      this.advance();
      return;
    }
    this.upOffer = offer;
    this.plates.hide();
    this.upPlate.show(
      offer.map((id) => ({
        id,
        next: (run.upgrades[id] ?? 0) + 1,
        max: UPGRADES.bank[id].max,
        vars: upgradeNumbers(id),
      })),
      (i) => this.pickUpgrade(i),
    );
    playSound('uiClick');
    logEvent(`upgrade:offer:${offer.join(',')}`);
  }

  /** Выбор сделан: штамп, через миг — следующий город */
  private pickUpgrade(i: number): void {
    const id = this.upOffer?.[i];
    if (!id || this.upDelay >= 0 || !takeUpgrade(this.run.upgrades, id, this.world.player)) return;
    this.upPlate.stamp(i);
    this.upDelay = this.cityT.scene.upgradeStampSeconds;
    playSound('dealAccept');
    vhsGlitch(this.L.glitchMs, this.L.glitchShiftPx);
    logEvent(`upgrade:take:${id}:${this.run.upgrades[id]}`);
  }

  /** Плакат итога закрыт (или L): следующий город, здоровье и патроны переносятся */
  private advance(): void {
    // цифры 1/2/3 выбора не должны переключить оружие в новом городе
    for (const a of ['weapon1', 'weapon2', 'weapon3'] as const) consumePressed(a);
    nextCity(this.run, this.stage);
    this.prevCity = this.story.cityName;
    this.buildCity(this.world.player);
    playSound('waveStart');
  }

  private showCleared(): void {
    const s = this.story;
    const { delivery: d, dailyResult, newStamp } = this.dispatch;
    const c = this.run.contract;
    this.clearedShown = true;
    if (dailyResult) {
      this.plates.daily(dailyResult, this.run.score, newStamp);
      playSound('bankScore');
      return;
    }
    this.plates.cleared({
      level: this.run.level,
      city: s.cityName,
      title: s.outro.title,
      lines: s.outro.lines,
      receipt: c ? {
        success: c.status === 'met',
        text: (newStamp ? t('dispatch.new') + ' · ' : '') + contractTitle(c) + ' · ' +
          (c.status === 'met' ? t('dispatch.paid', { n: this.run.chain }) : t('dispatch.failed')),
      } : undefined,
      pay: {
        bonus: c?.bonus ? { label: contractTitle(c) + ' +' + c.percent + '%', value: c.bonus } : undefined,
        name: s.waybill.cargo,
        stake: d?.stake ?? 0,
        cargo: d?.cargo ?? cargoPct(this.run.cargo),
        premium: d?.premium ? CARGO.intactMul : null,
        pay: d?.pay ?? 0,
      },
      score: this.run.score,
      kills: this.run.kills,
    });
    playSound('bankScore');
  }

  private endShift(): void {
    const run = this.run;
    if (!this.clearedShown || this.upOffer || !this.dispatch.finish()) return;
    this.plates.closed({
      city: this.story.cityName,
      cities: run.cleared,
      kills: run.kills,
      seconds: run.totalTime,
      completed: run.completedContracts,
      bonuses: run.orderBonuses,
      score: run.score,
      practice: isDebugRun(),
    });
    playSound('bankScore');
  }

  private showDead(): void {
    const run = this.run;
    const s = this.story;
    this.plates.dead({
      title: this.daily ? t('daily.title') : s.death.title,
      lines: s.death.lines,
      city: s.cityName,
      level: run.level,
      cleared: run.cleared,
      completedContracts: run.completedContracts,
      kills: run.kills,
      score: run.score,
      lost: run.stake,
      cargo: s.waybill.cargo,
      scores: this.dispatch.finalScores ?? [],
      shown: this.cityT.scene.scoresShown,
    });
  }

  // ------------------------------------------------------------------ отладка

  /** Снимок для бота: мир вокруг игрока, цель, дверь, что на экране */
  private peek(): Record<string, unknown> {
    const run = this.run;
    const { plan } = this.stage;
    const p = this.world.player;
    return {
      ...peekWorld(this, this.world),
      scene: 'city',
      phase: run.phase,
      daily: this.daily?.date,
      level: run.level,
      score: run.score,
      stake: run.stake,
      cargo: cargoPct(run.cargo),
      kills: run.kills,
      cleared: run.cleared,
      contract: run.contract ? { ...run.contract } : null,
      decoy: this.world.decoy
        ? { ...this.world.decoy, remaining: Math.max(0, this.world.decoy.readyAt - this.world.stats.kills) }
        : null,
      chain: run.chain,
      salvage: this.salvage.target(this.world),
      runTime: run.time,
      totalTime: run.totalTime,
      upgrades: { ...run.upgrades },
      weather: run.weather,
      goal: {
        kind: run.goal.kind,
        done: [...run.goal.done],
        spot: this.tools.goalSpot(),
        carrier: run.goal.carrier,
        drop: run.goal.drop,
      },
      hasKey: run.hasKey,
      doorOpen: run.doorOpen,
      door: doorSpot(plan, 1),
      hall: plan.bossArena.center,
      inHall: inHall(plan, p.x, p.y),
      ui: {
        briefing: run.phase === 'briefing',
        intro: this.introLeft > 0,
        cleared: run.phase === 'cleared' && this.clearedShown && !this.upOffer,
        closed: run.phase === 'closed',
        upgrade: this.upDelay < 0 ? this.upOffer : null,
        dead: run.phase === 'dead' && this.deadDelay < 0,
      },
    };
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    const run = this.run;
    switch (e.code) {
      case 'Enter':
      case 'NumpadEnter':
        if (e.target instanceof HTMLButtonElement && e.target.matches('.dispatch-offer,.shift-action')) return;
        if (run.phase === 'briefing') {
          e.preventDefault();
          this.begin();
        } else if (run.phase === 'cleared' && this.clearedShown && !this.upOffer) this.showUpgrades();
        break;
      case 'KeyF':
        this.endShift();
        break;
      case 'Digit1':
      case 'Digit2':
      case 'Digit3':
        if (run.phase === 'briefing' && e.code !== 'Digit3') this.begin(Number(e.code.slice(5)) - 1);
        else if (this.upOffer) this.pickUpgrade(Number(e.code.slice(5)) - 1);
        break;
      case 'KeyR':
        if (run.phase === 'closed' || run.phase === 'dead' || this.debug) this.restartRun();
        break;
      case 'KeyM':
        // в меню — перезагрузкой: профиль и рекорды уже сохранены
        if (run.phase === 'closed' || (run.phase === 'dead' && this.deadDelay < 0)) location.assign(location.pathname);
        break;
      // отладочные клавиши: поход после них в рекорды не идёт (src/core/runGuard.ts)
      case 'KeyT':
        if (!this.debug || run.phase !== 'search') break;
        markDebugRun();
        if (!run.hasKey) this.tools.jump('goal');
        else {
          const d = this.stage.plan.bossDoor;
          const p = this.world.player;
          this.tools.jump(Math.hypot(p.x - d.x, p.y - d.y) < 5 * CELL ? 'hall' : 'door');
        }
        break;
      case 'KeyK':
        if (this.debug) {
          markDebugRun();
          this.world.zombies.length = 0;
        }
        break;
      case 'KeyL':
        if (this.debug && !this.daily && run.phase !== 'closed' && run.phase !== 'dead' && run.phase !== 'briefing') {
          markDebugRun();
          this.advance();
        }
        break;
      case 'Tab':
      case 'F1':
        this.help.hidden = !this.help.hidden;
        e.preventDefault();
        break;
    }
  }

  // ------------------------------------------------------------------ сделки

  private showDealAccepted(i: number): void {
    playSound('dealAccept');
    this.dealPlate.stamp(this.L.dealStampSeconds);
    this.dealImgs[i].setTint(DEAL_OFF_TINT);
    this.view.trauma = Math.min(1, this.view.trauma + 0.35);
    logEvent(`deal:${this.stage.offers[i].id}`);
  }

  /** Плашка видна, пока игрок в радиусе автомата; розовое свечение — пока сделку можно взять */
  private updateDeals(): void {
    const p = this.world.player;
    const active = this.run.phase === 'search' && p.alive;
    const pulse = 0.75 + 0.25 * Math.sin(this.run.totalTime * Math.PI * 2 * this.L.exitGlow.pulseHz);
    let shown: DealOffer | null = null;
    this.stage.offers.forEach((o, i) => {
      // сделку, взятую в другом автомате этого города, второй уже не предложит
      const live = o.id !== null && !o.taken && !this.run.deals.includes(o.id);
      const near = live && active && offerInRange(o, p, this.dealsT);
      if (near) shown = o;
      this.dealHalos[i]
        .setVisible(live)
        .setScale(near ? 1.5 : 1.1)
        .setAlpha(0.7 * pulse);
    });
    this.dealPlate.set((shown as DealOffer | null)?.id ?? null);
  }

  // ------------------------------------------------------------------ кадр

  private simulating(): boolean {
    const phase = this.run.phase;
    if (phase === 'briefing' || phase === 'closed' || this.clearedShown) return false;
    return this.introLeft <= 0;
  }

  update(_time: number, deltaMs: number): void {
    if (this.pauseGate()) return;
    // замедление после смерти игрока или босса — во view, числа в feel.json
    // темп игры из настроек; &speed= — отладка для прогонов бота
    const dt = this.view.slow(Math.min(deltaMs / 1000, 0.25)) * (this.daily ? 1 : this.speed * settings().speed);
    this.simulateFrame(dt);
    this.updateTransitions(dt);
    this.renderFrame(dt);
  }

  private simulateFrame(dt: number): void {
    const w = this.world;
    this.rig.readAim(w);

    // хит-стоп: симуляция замирает, картинка и тряска — нет
    if (this.view.hitStop > 0) this.view.hitStop -= dt;
    else if (this.introLeft > 0) {
      this.introLeft -= dt;
      if (this.introLeft <= 0) this.plates.bossIntro(null);
    } else if (this.simulating()) {
      this.acc += dt;
      const t0 = performance.now();
      let steps = 0;
      while (this.acc >= STEP) {
        this.acc -= STEP;
        steps++;
        // нажатие съедается каждый шаг: E вдали от автомата не должно сработать позже
        const use = consumePressed('use');
        const status = this.run.contract?.status;
        const input = this.rig.readInput(w);
        input.decoy = consumePressed('decoy');
        this.tools.driveBot(input);
        stepCity(this.run, this.stage, this.dealsT, input, use, this.events_);
        if (status === 'active' && this.run.contract?.status !== 'active') {
          playSound(this.run.contract?.status === 'met' ? 'pickupAmmo' : 'empty');
        }
        // после похода: босс, которого он поставил в этом шаге, тоже должен попасть во view
        this.view.onEvents(w);
        this.decoyView.onEvents(w);
        this.bossView.onEvents(w);
        this.poiView.onEvents(w);
        this.light.onEvents(w);
        this.slime.onEvents(w);
        if (this.onRunEvents() || this.view.hitStop > 0) {
          this.acc = 0;
          break;
        }
      }
      if (steps > 0) {
        const ms = (performance.now() - t0) / steps;
        this.stepMs += (ms - this.stepMs) * 0.05;
        // первая секунда — прогрев JIT, в максимум не идёт
        if (this.run.time > 1) this.stepMsMax = Math.max(this.stepMsMax, ms);
      }
    }
  }

  private updateTransitions(dt: number): void {
    if (this.clearedDelay >= 0) {
      this.clearedDelay -= dt;
      if (this.clearedDelay < 0) this.showCleared();
    }
    if (this.deadDelay >= 0) {
      this.deadDelay -= dt;
      if (this.deadDelay < 0) this.showDead();
    }
    if (this.upDelay >= 0) {
      this.upDelay -= dt;
      if (this.upDelay < 0) this.advance();
    }
  }

  private renderFrame(dt: number): void {
    // Выбор улучшения мог сменить город в этом же кадре.
    const w = this.world;
    this.view.render(w, dt);
    this.decoyView.render(w, dt);
    const order = this.run.contract;
    this.salvage.render(w, this.run.phase === 'search' && order?.kind === 'salvage' && order.status === 'active');
    this.decoyButton.update(w, this.run.phase === 'search');
    this.bossView.render(w, dt);
    this.slime.render(w, dt);
    this.pop.update(dt);
    const g = this.run.goal;
    const carrier = g.carrier >= 0 ? w.zombies.find((z) => z.id === g.carrier) : undefined;
    this.cityView.update(
      {
        hasKey: this.run.hasKey,
        doorOpen: this.run.doorOpen,
        done: g.done,
        drop: g.drop,
        carrier: carrier ? { x: carrier.x, y: carrier.y, angle: carrier.angle } : null,
      },
      dt,
    );
    this.poiView.update(w, this.stage.pois, dt);
    this.weatherView.update(w, dt);
    // сирена воет, пока не выдохнется или пока её не разобьют
    if (this.stage.pois.siren && this.simulating() && (this.sirenBeep -= dt) <= 0) {
      this.sirenBeep = 0.45;
      playSound('exitTick');
    }
    if (this.forcedShake > 0) this.view.trauma = Math.max(this.view.trauma, this.forcedShake);
    this.rig.updateCamera(w, this.view, dt, this.forcedShake > 0);
    this.light.render(w, cityLights(this.light, this.stage, this.run), dt, this.stage.pois.lantern > 0);
    this.bar.update(w);
    this.updateDeals();
    this.updateDistrict();
    renderCityHud(this.hud, this.plates, this.run, this.stage, this.story, !!this.daily);
    cityMetrics(this.run, this.stage, this.story, this.district, this.stepMs, this.stepMsMax);
  }

  /** true — симуляцию в этом кадре дальше не шагаем */
  private onRunEvents(): boolean {
    const S = this.cityT.scene;
    const story = this.story;
    let stop = false;
    for (const e of this.events_) {
      if (e.type !== 'scored') logEvent(`city:${e.type}`);
      switch (e.type) {
        case 'dealAccepted':
          this.showDealAccepted(e.index);
          break;
        case 'keyTaken':
          playSound('exitOpen');
          vhsGlitch(this.L.glitchMs, this.L.glitchShiftPx);
          this.view.trauma = Math.min(1, this.view.trauma + 0.4);
          this.plates.toast(story.keyPickup, S.toastSeconds, 'good', t('city.alarm'));
          break;
        case 'goalPart':
          playSound('bankScore');
          this.view.trauma = Math.min(1, this.view.trauma + 0.25);
          this.plates.toast(story.goalPart, S.toastSeconds, 'good', e.total > 1 ? `${e.done}/${e.total}` : undefined);
          break;
        case 'carrierFlee':
          playSound('empty');
          this.plates.toast(t('city.goal.flee'), S.toastSeconds, 'warn');
          break;
        case 'doorLocked':
          playSound('empty');
          this.plates.toast(story.doorLocked, S.toastSeconds, 'warn');
          break;
        case 'heard':
          // орда услышала выстрелы: тихий рык и короткая плашка, без тряски
          playSound('zombieWindup', { volume: this.cityT.noise.soundVolume });
          this.plates.toast(t('city.heard'), this.cityT.noise.toastSeconds, 'warn');
          break;
        case 'bossSpawned':
          vhsGlitch(this.L.glitchMs, this.L.glitchShiftPx);
          this.view.trauma = Math.min(1, this.view.trauma + 0.5);
          this.plates.bossIntro(story.bossIntro);
          this.introLeft = S.introSeconds;
          stop = true;
          break;
        case 'bossDefeated':
          this.plates.toast(story.bossDefeated, S.toastSeconds, 'good');
          break;
        case 'cityCleared': {
          this.dispatch.delivered(e);
          if (this.daily) stop = true;
          this.clearedDelay = S.clearedDelay;
          window.__metrics.completed = true;
          break;
        }
        case 'cargoHit':
          this.hud.dent(e.back);
          if (e.back) {
            // удар в спину: хруст над рюкзаком — видно и слышно, что мнётся груз, а не только здоровье
            const p = this.world.player;
            this.pop.pop(p.x, p.y, p.angle);
            playSound('crateHit', { volume: 0.8 });
          }
          break;
        case 'died':
          this.dispatch.finish();
          vhsGlitch(this.L.glitchMs, this.L.glitchShiftPx);
          this.deadDelay = this.L.deadPlateDelay;
          break;
        case 'poi':
          presentPoi(e, this.plates, this.view, this.L);
          break;
      }
    }
    return stop;
  }

  /** Вошёл в новый квартал — короткая плашка с его названием */
  private updateDistrict(): void {
    if (this.run.phase !== 'search') return;
    const p = this.world.player;
    const i = this.cityView.districtAt(p.x, p.y);
    if (i < 0 || i === this.district) return;
    this.district = i;
    const kind = this.stage.plan.districts[i].kind;
    const name = this.story.districtNames[kind];
    if (name) this.plates.toast(name, this.cityT.scene.districtSeconds, 'note', t('city.district'));
    logEvent(`district:${kind}`);
  }
}
