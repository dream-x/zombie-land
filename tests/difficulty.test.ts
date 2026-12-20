import { expect, test } from 'vitest';
import { STEP } from '../src/core/config';
import {
  createCityRun,
  enterCity,
  loadCityRunTuning,
  startSearch,
  stepCityRun,
  type CityEvent,
} from '../src/systems/cityRun';
import { loadDealsTuning } from '../src/systems/deals';
import { DIFFICULTY, DIFFICULTY_IDS, type DifficultyId } from '../src/systems/difficulty';
import { hurtPlayer } from '../src/systems/player';
import { createRun, loadRunTuning, stepRun, type RunEvent } from '../src/systems/run';
import { createDirector, loadWavesTuning, stepDirector } from '../src/systems/waves';
import {
  createArena,
  createWorld,
  generateBoss,
  loadTuning,
  spawnBoss,
  spawnZombie,
  type World,
} from '../src/systems/world';

const died = (w: World): void =>
  void w.events.push({ type: 'zombieDied', id: 1, kind: 'shambler', x: 0, y: 0, by: 'shotgun', angle: 0 });

/** Мир «Арены» нужной сложности: здоровье зомби и босса, урон по игроку, очки за убийство, пауза между пачками */
function arena(id: DifficultyId): {
  zombieHp: number;
  bossHp: number;
  playerHp: number;
  score: number;
  interval: number;
} {
  const w = createWorld({
    seed: 1,
    arena: createArena(24, 14),
    tuning: loadTuning(),
    playerX: 60,
    playerY: 60,
    difficulty: DIFFICULTY[id],
  });
  const zombieHp = spawnZombie(w, 'shambler', 300, 200).maxHp;
  const bossHp = spawnBoss(w, generateBoss(3, 2, undefined, w.tuning.boss), 200, 100).maxHp;
  hurtPlayer(w, 10, 0, 0);
  const run = createRun(loadRunTuning());
  const dir = createDirector(w, 1, loadWavesTuning());
  const out: RunEvent[] = [];
  w.events.length = 0;
  died(w);
  stepRun(run, w, dir, { x: -999, y: -999, r: 1 }, STEP, out);
  // первая пачка волны: директор ставит паузу до следующей
  w.zombies.length = 0;
  while (dir.phase !== 'spawning') stepDirector(dir, w, STEP, out);
  stepDirector(dir, w, STEP, out);
  return { zombieHp, bossHp, playerHp: w.player.hp, score: run.atStake, interval: dir.timer + STEP };
}

// Сложность меняет здоровье врагов, урон по игроку, очки и темп появления ровно на свои множители; «норма» — без изменений.
test('difficulty_scales_arena_hp_damage_score_and_spawn_tempo', () => {
  const t = loadTuning();
  const normal = arena('normal');
  expect(normal.zombieHp).toBe(t.zombies.shambler.hp);
  expect(normal.playerHp).toBe(t.player.hp - 10);
  expect(normal.interval).toBeCloseTo(loadWavesTuning().spawn.interval);
  for (const id of DIFFICULTY_IDS) {
    const d = DIFFICULTY[id];
    const r = arena(id);
    expect(r.zombieHp).toBeCloseTo(normal.zombieHp * d.zombieHp);
    expect(r.bossHp).toBe(Math.round(normal.bossHp * d.zombieHp));
    expect(r.playerHp).toBeCloseTo(t.player.hp - 10 * d.damage);
    expect(r.score).toBe(Math.round(normal.score * d.score));
    expect(r.interval).toBeCloseTo(normal.interval / d.spawn);
  }
  // кошмар труднее, лёгкая — проще, и за трудность платят очками
  expect(DIFFICULTY.nightmare.damage).toBeGreaterThan(1);
  expect(DIFFICULTY.easy.damage).toBeLessThan(1);
  expect(DIFFICULTY.nightmare.score).toBeGreaterThan(DIFFICULTY.easy.score);
});

// Поход: сложность передаётся в мир города и умножает очки так же, как в «Арене».
test('difficulty_reaches_city_world_and_scales_city_score', () => {
  const score = (id: DifficultyId): number => {
    const run = createCityRun(5, loadCityRunTuning(), loadWavesTuning(), 2);
    const stage = enterCity(run, loadTuning(), loadDealsTuning(), null, DIFFICULTY[id]);
    expect(stage.world.difficulty).toBe(DIFFICULTY[id]);
    startSearch(run);
    stage.world.events.length = 0;
    died(stage.world);
    const out: CityEvent[] = [];
    stepCityRun(run, stage, STEP, out);
    // оплата копится за груз города, выплачивается при вручении
    return run.stake;
  };
  const normal = score('normal');
  expect(normal).toBeGreaterThan(0);
  expect(score('nightmare')).toBe(Math.round(normal * DIFFICULTY.nightmare.score));
  expect(score('easy')).toBe(Math.round(normal * DIFFICULTY.easy.score));
});
