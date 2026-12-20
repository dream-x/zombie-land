import type { Rng } from '../core/rng';
import type { BossSpec, BossTuning, BossWeapon, Chassis } from './bossGen';
import type { Decoy } from './decoy';
import type { Difficulty } from './difficulty';

export type WeaponId = 'crowbar' | 'shotgun' | 'uzi';
export type GunId = 'shotgun' | 'uzi';
export type ZombieKind = 'shambler' | 'runner' | 'fatty' | 'spitter';
export type PickupKind = 'medkit' | 'shells' | 'uziAmmo';
/** чем нанесён урон зомби: оружие игрока или взрыв гранаты из ящика */
export type DamageSource = WeaponId | 'grenade';
export type CrateOutcome = 'medkit' | 'shells' | 'uziAmmo' | 'grenade' | 'clown' | 'jackpot';
export type ZombieState = 'chase' | 'windup' | 'recover' | 'dead';

/** Сетка клеток CELL×CELL px, 1 = стена */
export interface Arena {
  w: number;
  h: number;
  solid: Uint8Array;
}

export interface Input {
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  fire: boolean;
  decoy?: boolean;
  weapon: WeaponId | null;
}

export interface PlayerTuning {
  radius: number;
  speed: number;
  hp: number;
  invuln: number;
  startWeapon: WeaponId;
  emptyClickInterval: number;
  /** доля расталкивания, которая достаётся игроку при наложении на зомби (0 = игрок — танк) */
  pushShare: number;
  /** «Вампир»: не больше стольких единиц лечения за секунду (босс с подмогой не лечит бесконечно) */
  leechPerSecond: number;
}

export interface CrowbarTuning {
  damage: number;
  cooldown: number;
  knockback: number;
  noise: number;
  arcDeg: number;
  range: number;
  /** плевок отбивается чуть дальше удара: запас к дальности, px */
  parryPad: number;
  swingTime: number;
  /** доля замаха, на которой наносится урон */
  hitAt: number;
  /** силы: сколько ударов подряд до усталости */
  stamina: number;
  /** восстановление сил, ударов/с */
  staminaRegen: number;
  /** пауза после удара до начала отдыха, с */
  staminaDelay: number;
  /** уставший удар: множитель кулдауна */
  tiredCooldown: number;
  /** уставший удар: множитель урона и отброса */
  tiredDamage: number;
}

export interface GunTuning {
  damage: number;
  cooldown: number;
  knockback: number;
  noise: number;
  pellets: number;
  spreadDeg: number;
  bulletSpeed: number;
  bulletRadius: number;
  range: number;
  muzzle: number;
  ammoPerShot: number;
  startAmmo: number;
  maxAmmo: number;
}

export interface WeaponsTuning {
  crowbar: CrowbarTuning;
  shotgun: GunTuning;
  uzi: GunTuning;
}

export interface ZombieTuning {
  hp: number;
  speed: number;
  /** урон удара; 0 = в ближний бой не лезет */
  damage: number;
  radius: number;
  score: number;
  knockbackMul: number;
}

export interface RunnerTuning extends ZombieTuning {
  /** зигзаг: размах бокового хода в долях скорости; 0 — бежит прямо */
  zigzag: number;
  zigzagHz: number;
}

export interface FattyTuning extends ZombieTuning {
  /** лопается при смерти: урон зомби в радиусе, немного — игроку вплотную, лужа слизи */
  burst: {
    radius: number;
    damage: number;
    knockback: number;
    playerRadius: number;
    playerDamage: number;
    puddleR: number;
    puddleLife: number;
    puddleMul: number;
    puddleGrow: number;
  };
}

export interface SpitterTuning extends ZombieTuning {
  keepNear: number;
  keepFar: number;
  spitRange: number;
  spitInterval: number;
  spitSpeed: number;
  spitDamage: number;
  spitLife: number;
  spitRadius: number;
}

export interface ZombiesTuning {
  common: {
    /** зазор между кругами, с которого зомби начинает замах */
    attackReach: number;
    hitSlack: number;
    windup: number;
    recover: number;
    spitRecover: number;
    /** время, за которое отброс гаснет до ~5% */
    knockbackDecay: number;
    separation: number;
  };
  shambler: ZombieTuning;
  runner: RunnerTuning;
  fatty: FattyTuning;
  spitter: SpitterTuning;
}

export interface DropsTuning {
  pickupRadius: number;
  crowbarAmmoChance: number;
  shells: number;
  uziAmmo: number;
  medkitHeal: number;
  /** «Магнит»: скорость, с которой находка летит к игроку, px/с */
  magnetSpeed: number;
}

export interface CratesTuning {
  hp: number;
  /** полуширина тела ящика для удара монтировкой, px */
  radius: number;
  /** веса исходов: доля = вес / сумма */
  weights: Record<CrateOutcome, number>;
  fuse: number;
  tickInterval: number;
  blastRadius: number;
  blastDamage: number;
  /** доля blastDamage, которая достаётся игроку */
  blastPlayerMul: number;
  blastKnockback: number;
  clownCount: number;
  jackpotScore: number;
}

export interface Tuning {
  player: PlayerTuning;
  weapons: WeaponsTuning;
  zombies: ZombiesTuning;
  drops: DropsTuning;
  crates: CratesTuning;
  boss: BossTuning;
}

/**
 * Слой сделок поверх tuning: симуляция умножает на него числа в момент чтения.
 * Все поля — множители (1 = без изменений), кроме maxHpAdd — прибавки к здоровью.
 */
export interface Mods {
  shotgunPellets: number;
  shotgunCooldown: number;
  playerSpeed: number;
  maxHpAdd: number;
  scoreMul: number;
  medkitHeal: number;
  crowbarDamage: number;
  ammoPickup: number;
  uziPickup: number;
  zombieSpeed: number;
  // прокачка похода по городам; в «Арене» нейтральны
  crowbarRange: number;
  crowbarArc: number;
  uziMaxAmmo: number;
  /** прибавка к шансу патронов с убитого монтировкой */
  crowbarAmmoAdd: number;
  /** с неуязвимости после удара монтировкой, который кого-то задел */
  crowbarGuard: number;
  /** шанс, что убитый монтировкой взорвётся (взрыв не ранит игрока) */
  crowbarBlast: number;
  /** погода города: дальность плевка и дистанция плевуна (туман) */
  spitRange: number;
  /** «Магнит»: радиус, из которого находки летят к игроку, клеток; 0 — нет */
  magnet: number;
  /** «Вампир»: здоровья за убийство; 0 — нет */
  vampire: number;
}

export interface Player {
  x: number;
  y: number;
  r: number;
  hp: number;
  maxHp: number;
  angle: number;
  weapon: WeaponId;
  ammo: { shells: number; uzi: number };
  /** остаток кулдауна текущего оружия, с */
  cooldown: number;
  invuln: number;
  /** 0..1 — прогресс замаха монтировки, 0 — покой */
  swing: number;
  alive: boolean;
  // внутреннее состояние симуляции
  cooldowns: Record<WeaponId, number>;
  /** отброс взрывом, px/с; гаснет как у зомби */
  knockX: number;
  knockY: number;
  swingHit: boolean;
  /** силы монтировки в ударах: удар тратит 1, отдых возвращает */
  stamina: number;
  staminaWait: number;
  /** текущий замах сделан без сил: слабее */
  swingTired: boolean;
  emptyTimer: number;
  /** запас лечения «Вампира»: копится до leechPerSecond, убийство его тратит */
  leech: number;
}

export interface Zombie {
  id: number;
  kind: ZombieKind;
  x: number;
  y: number;
  r: number;
  hp: number;
  maxHp: number;
  angle: number;
  state: ZombieState;
  stateTime: number;
  knockX: number;
  knockY: number;
  /** плевун: время до следующего плевка */
  attackTimer: number;
  /** курьер города: не нападает, а убегает от игрока. dist — с какого расстояния, px; speed — px/с; on — уже бежит */
  /** убегает от игрока (курьер, носитель ключа); to — куда бредёт шагом walk, пока не убегает */
  flee?: { dist: number; speed: number; on: boolean; to?: { x: number; y: number }; walk?: number };
}

export interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  from: GunId;
}

export interface Spit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

export interface Pickup {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
  age: number;
}

export interface Crate {
  id: number;
  x: number;
  y: number;
  hp: number;
}

export type PropKind = 'barrel' | 'nest' | 'fuse' | 'cage' | 'gate' | 'slot' | 'siren' | 'switch';

/** Тело места интереса в городе: занимает клетку, пока цело. hp = Infinity — не ломается */
export interface Prop {
  id: number;
  kind: PropKind;
  /** id места интереса в плане города */
  poi: number;
  x: number;
  y: number;
  hp: number;
  /** урон засчитывается только с той стороны, куда смотрит эта нормаль (засов ворот) */
  guard?: { nx: number; ny: number };
  /** рубильник цели включён */
  on?: boolean;
}

/** Круг, в котором игрок и зомби вязнут: скорость × mul */
export interface SlowZone {
  x: number;
  y: number;
  r: number;
  mul: number;
}

/** Лужа слизи, которая растёт, стоит и сохнет (дождь города, лопнувший толстяк); zone лежит в world.slowZones */
export interface Puddle {
  zone: SlowZone;
  /** полный радиус, px */
  r: number;
  age: number;
  life: number;
  /** с на рост и на высыхание */
  grow: number;
}

export interface Grenade {
  id: number;
  x: number;
  y: number;
  fuse: number;
}

export type BossState = 'intro' | 'move' | 'telegraph' | 'attack' | 'recover' | 'stunned' | 'roar' | 'dead';
/** оружие из спецификации плюс встроенная винтовка киборга */
export type BossAttack = BossWeapon | 'rifle';

/** Зона удара на полу: по ней рисуется красный телеграф и по ней же считается урон */
export type BossZone =
  | { type: 'line'; x: number; y: number; angle: number; length: number; width: number }
  | { type: 'ring'; x: number; y: number; inner: number; outer: number }
  | { type: 'cone'; x: number; y: number; angle: number; half: number; range: number }
  | { type: 'circles'; points: { x: number; y: number }[]; r: number };

export interface Boss {
  id: number;
  spec: BossSpec;
  /** осколок босса с модификатором split: без фаз и без очков */
  mini: boolean;
  x: number;
  y: number;
  r: number;
  /** куда смотрит: броня armored прикрывает эту сторону */
  angle: number;
  hp: number;
  maxHp: number;
  state: BossState;
  stateTime: number;
  attack: BossAttack | null;
  zone: BossZone | null;
  /** 0 → 1 (66% hp) → 2 (33% hp) */
  phase: number;
  enraged: boolean;
  // внутреннее
  attackTimer: number;
  attackIndex: number;
  sinceHurt: number;
  /** текущая скорость грузовика, px/с */
  roll: number;
  orbitDir: number;
  orbitTimer: number;
  volleysLeft: number;
  volleyTimer: number;
  travelled: number;
}

export interface BossShot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  dmg: number;
  r: number;
  kind: 'spit' | 'rifle';
}

export interface BossMine {
  id: number;
  x: number;
  y: number;
  fuse: number;
  r: number;
  dmg: number;
}

export type SimEvent =
  | { type: 'decoyDrop' }
  | { type: 'decoyTick' }
  | { type: 'decoyPop'; x: number; y: number }
  | { type: 'swing'; x: number; y: number; angle: number }
  | { type: 'shot'; weapon: GunId; x: number; y: number; angle: number }
  | { type: 'empty'; weapon: GunId }
  | { type: 'tired' }
  | { type: 'weaponSwitched'; weapon: WeaponId }
  | { type: 'zombieHit'; id: number; kind: ZombieKind; x: number; y: number; by: DamageSource; dmg: number; angle: number }
  | { type: 'zombieDied'; id: number; kind: ZombieKind; x: number; y: number; by: DamageSource; angle: number }
  | { type: 'zombieWindup'; id: number; x: number; y: number }
  | { type: 'spit'; x: number; y: number }
  /** монтировка сбила плевок */
  | { type: 'spitParried'; x: number; y: number; angle: number }
  /** толстяк лопнул: волна слизи радиуса radius, на месте — лужа */
  | { type: 'slimeBurst'; x: number; y: number; radius: number }
  | { type: 'playerHurt'; dmg: number; x: number; y: number; hp: number }
  | { type: 'playerDied' }
  | { type: 'pickup'; kind: PickupKind; x: number; y: number }
  | { type: 'drop'; kind: PickupKind; x: number; y: number }
  | { type: 'bulletWall'; x: number; y: number }
  | { type: 'crateHit'; id: number; x: number; y: number; angle: number }
  /** points — «сырые» очки джекпота; множители применяет забег */
  | { type: 'crateOpened'; id: number; outcome: CrateOutcome; x: number; y: number; points: number }
  | { type: 'grenadeTick'; id: number; x: number; y: number }
  /** blocked — удар не засчитан: тело не ломается или бьют не с той стороны */
  | { type: 'propHit'; id: number; kind: PropKind; poi: number; x: number; y: number; angle: number; blocked: boolean }
  | { type: 'propBroken'; id: number; kind: PropKind; poi: number; x: number; y: number }
  | { type: 'explosion'; x: number; y: number; radius: number }
  | { type: 'bossSpawn'; id: number; x: number; y: number; chassis: Chassis; mini: boolean }
  | { type: 'bossTelegraph'; id: number; kind: BossAttack; zone: BossZone; duration: number }
  | { type: 'bossAttack'; id: number; kind: BossAttack; x: number; y: number; angle: number }
  | { type: 'bossShot'; kind: 'spit' | 'rifle'; x: number; y: number }
  | { type: 'bossHit'; id: number; x: number; y: number; by: DamageSource; dmg: number; angle: number; blocked: boolean }
  | { type: 'bossPhase'; id: number; x: number; y: number; phase: number; enraged: boolean }
  | { type: 'bossStunned'; id: number; x: number; y: number }
  | { type: 'bossMineBlast'; x: number; y: number; radius: number }
  /** final — живых боссов и осколков не осталось: город зачищен */
  | { type: 'bossDied'; id: number; x: number; y: number; angle: number; mini: boolean; final: boolean; score: number };

/** Пространственный хеш зомби: связные списки в типизированных массивах, без аллокаций в шаге */
export interface Grid {
  cols: number;
  rows: number;
  head: Int32Array;
  next: Int32Array;
}

/** Поле расстояний до игрока в обход стен: по нему зомби огибают препятствия */
export interface Flow {
  /** Меняется при каждом пересчёте поля, в том числе после разрушения препятствий. */
  revision: number;
  /** шагов по клеткам до клетки игрока; 32767 — недостижимо */
  dist: Int16Array;
  /** клетка игрока, для которой поле посчитано; -1 — ещё не считали */
  cell: number;
  /** то же для тел шире клетки (толстяк): шаги по квадратам 2×2, индекс — левая верхняя клетка квадрата */
  wide: Int16Array;
  /** клетка игрока, для которой посчитано wide; считается лениво, когда спросит первый толстяк */
  wideCell: number;
}

export interface World {
  time: number;
  arena: Arena;
  tuning: Tuning;
  rng: Rng;
  player: Player;
  decoy: Decoy | null;
  zombies: Zombie[];
  bullets: Bullet[];
  spits: Spit[];
  pickups: Pickup[];
  crates: Crate[];
  grenades: Grenade[];
  props: Prop[];
  slowZones: SlowZone[];
  puddles: Puddle[];
  bosses: Boss[];
  bossShots: BossShot[];
  bossMines: BossMine[];
  /** множители взятых сделок; сцена пересчитывает из Run.deals */
  mods: Mods;
  /** сложность этого уровня или города: задаётся при создании мира, посреди мира не меняется */
  difficulty: Difficulty;
  events: SimEvent[];
  zombieSpeedMul: number;
  stats: { kills: number; killsByCrowbar: number; shotsFired: number; damageTaken: number; score: number };
  // внутреннее
  nextId: number;
  bulletPool: Bullet[];
  spitPool: Spit[];
  bossShotPool: BossShot[];
  /** толстяки, умершие в этом шаге: лопнут в его конце */
  bursts: Zombie[];
  grid: Grid;
  flow: Flow;
}
