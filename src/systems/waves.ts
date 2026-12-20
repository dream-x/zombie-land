import { CELL } from '../core/config';
import type { Rng } from '../core/rng';
import wavesJson from '../data/tuning/waves.json';
import type { RunEvent } from './run';
import { isSolidCell, spawnZombie, type World, type ZombieKind } from './world';

export interface WavesTuning {
  wavesPerLevel: number;
  /** пауза перед первой волной уровня, с */
  startDelay: number;
  breather: number;
  budget: { base: number; perLevel: number; perWave: number };
  cost: Record<ZombieKind, number>;
  spawn: {
    batchMin: number;
    batchMax: number;
    interval: number;
    minDist: number;
    preferMin: number;
    preferMax: number;
    jitter: number;
  };
  scaling: { hpPerLevel: number; speedPerLevel: number; speedCap: number };
  composition: {
    /** после этого уровня доли бегунов и плевунов растут на driftPerLevel за уровень */
    driftAfterLevel: number;
    /** introShare — доля в последней волне на уровнях до fromLevel */
    runner: { introShare: number; fromLevel: number; share: number; driftPerLevel: number; maxShare: number };
    spitter: { fromLevel: number; share: number; driftPerLevel: number; maxShare: number };
    fatty: { fromLevel: number; levelsPerExtra: number; earlierWaveFromLevel: number; maxBudgetShare: number };
  };
}

export interface WaveDirector {
  level: number;
  /** номер текущей волны с 1; 0 — до первой */
  wave: number;
  waves: number;
  phase: 'spawning' | 'fighting' | 'breather' | 'done';
  timer: number;
  toSpawn: ZombieKind[];
  alive: number;
  tuning: WavesTuning;
}

export function loadWavesTuning(): WavesTuning {
  return structuredClone(wavesJson);
}

export function levelHpMul(level: number, tuning: WavesTuning): number {
  return 1 + tuning.scaling.hpPerLevel * (level - 1);
}

export function levelSpeedMul(level: number, tuning: WavesTuning): number {
  return Math.min(tuning.scaling.speedCap, 1 + tuning.scaling.speedPerLevel * (level - 1));
}

export function waveBudget(level: number, waveIndex: number, tuning: WavesTuning): number {
  return tuning.budget.base + tuning.budget.perLevel * level + tuning.budget.perWave * waveIndex;
}

/** Состав волны в порядке появления; waveIndex с 0 */
export function composeWave(level: number, waveIndex: number, tuning: WavesTuning, rng: Rng): ZombieKind[] {
  const c = tuning.composition;
  const lastWave = tuning.wavesPerLevel - 1;
  const out: ZombieKind[] = [];
  let budget = waveBudget(level, waveIndex, tuning);
  const add = (kind: ZombieKind, count: number): void => {
    const n = Math.max(0, Math.min(count, Math.floor(budget / tuning.cost[kind])));
    for (let i = 0; i < n; i++) out.push(kind);
    budget -= n * tuning.cost[kind];
  };

  if (level >= c.fatty.fromLevel) {
    const peak = 1 + Math.floor((level - c.fatty.fromLevel) / c.fatty.levelsPerExtra);
    const cap = Math.floor((budget * c.fatty.maxBudgetShare) / tuning.cost.fatty);
    if (waveIndex >= lastWave) add('fatty', Math.min(peak, cap));
    else if (waveIndex === lastWave - 1 && level >= c.fatty.earlierWaveFromLevel) add('fatty', Math.min(peak - 1, cap));
  }

  const drift = Math.max(0, level - c.driftAfterLevel);
  let spitterShare = 0;
  if (level >= c.spitter.fromLevel) {
    spitterShare = Math.min(c.spitter.maxShare, c.spitter.share + c.spitter.driftPerLevel * drift);
  }
  let runnerShare = 0;
  if (level >= c.runner.fromLevel) {
    runnerShare = Math.min(c.runner.maxShare, c.runner.share + c.runner.driftPerLevel * drift);
  } else if (waveIndex >= lastWave) {
    runnerShare = c.runner.introShare;
  }

  const rest = budget;
  add('spitter', Math.round((rest * spitterShare) / tuning.cost.spitter));
  add('runner', Math.round((rest * runnerShare) / tuning.cost.runner));
  add('shambler', Infinity);

  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function createDirector(world: World, level: number, tuning: WavesTuning): WaveDirector {
  return {
    level,
    wave: 0,
    waves: tuning.wavesPerLevel,
    phase: 'breather',
    timer: tuning.startDelay,
    toSpawn: [],
    alive: world.zombies.length,
    tuning,
  };
}

/** Раз в фиксированный шаг ПОСЛЕ шага мира: мёртвые к этому моменту уже убраны из world.zombies */
export function stepDirector(dir: WaveDirector, world: World, dt: number, out: RunEvent[]): void {
  const t = dir.tuning;
  if (dir.phase === 'breather') {
    dir.timer -= dt;
    if (dir.timer <= 0) {
      dir.wave++;
      dir.toSpawn = composeWave(dir.level, dir.wave - 1, t, world.rng);
      dir.phase = 'spawning';
      dir.timer = 0;
      out.push({ type: 'waveStart', wave: dir.wave, waves: dir.waves });
    }
  } else if (dir.phase === 'spawning') {
    dir.timer -= dt;
    if (dir.timer <= 0) {
      dir.timer += t.spawn.interval / world.difficulty.spawn;
      spawnBatch(dir, world);
      if (dir.toSpawn.length === 0) dir.phase = 'fighting';
    }
  } else if (dir.phase === 'fighting' && world.zombies.length === 0) {
    out.push({ type: 'waveCleared', wave: dir.wave });
    if (dir.wave >= dir.waves) {
      dir.phase = 'done';
      out.push({ type: 'levelCleared' });
    } else {
      dir.phase = 'breather';
      dir.timer = t.breather;
    }
  }
  dir.alive = world.zombies.length;
}

// переиспользуются между пачками, чтобы не мусорить в шаге
const preferred: number[] = [];
const allowed: number[] = [];

function spawnBatch(dir: WaveDirector, world: World): void {
  const s = dir.tuning.spawn;
  const { arena, player, rng } = world;
  preferred.length = 0;
  allowed.length = 0;
  let farthest = -1;
  let farthestD2 = -1;
  for (let cy = 0; cy < arena.h; cy++) {
    for (let cx = 0; cx < arena.w; cx++) {
      if (isSolidCell(arena, cx, cy)) continue;
      const dx = (cx + 0.5) * CELL - player.x;
      const dy = (cy + 0.5) * CELL - player.y;
      const d2 = dx * dx + dy * dy;
      const cell = cy * arena.w + cx;
      if (d2 > farthestD2) {
        farthestD2 = d2;
        farthest = cell;
      }
      if (d2 < s.minDist * s.minDist) continue;
      allowed.push(cell);
      if (d2 >= s.preferMin * s.preferMin && d2 <= s.preferMax * s.preferMax) preferred.push(cell);
    }
  }
  if (farthest < 0) {
    dir.toSpawn.length = 0; // арена без свободных клеток: волна не должна зависнуть
    return;
  }
  const cells = preferred.length > 0 ? preferred : allowed;
  const hpMul = levelHpMul(dir.level, dir.tuning);
  const count = Math.min(dir.toSpawn.length, rng.int(s.batchMin, s.batchMax));
  for (let i = 0; i < count; i++) {
    const kind = dir.toSpawn.pop()!;
    const cell = cells.length > 0 ? rng.pick(cells) : farthest;
    const x = ((cell % arena.w) + 0.5) * CELL + (rng.next() * 2 - 1) * s.jitter;
    const y = (Math.floor(cell / arena.w) + 0.5) * CELL + (rng.next() * 2 - 1) * s.jitter;
    const z = spawnZombie(world, kind, x, y);
    z.maxHp = Math.round(z.maxHp * hpMul);
    z.hp = z.maxHp;
  }
}
