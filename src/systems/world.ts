import { createRng } from '../core/rng';
import bossJson from '../data/tuning/boss.json';
import cratesJson from '../data/tuning/crates.json';
import dropsJson from '../data/tuning/drops.json';
import playerJson from '../data/tuning/player.json';
import weaponsJson from '../data/tuning/weapons.json';
import zombiesJson from '../data/tuning/zombies.json';
import { removeDeadBosses, updateBosses } from './boss';
import { updateGrenades } from './crates';
import { stepDecoy } from './decoy';
import { noMods } from './deals';
import { DIFFICULTY, type Difficulty } from './difficulty';
import { updatePickups } from './drops';
import { createFlow } from './flow';
import { createPlayer, updatePlayer } from './player';
import { updatePuddles } from './props';
import { updateBullets, updateSpits } from './projectiles';
import { createGrid } from './separation';
import type { Arena, Input, PlayerTuning, Tuning, World } from './types';
import { burstFatties, removeDeadZombies, updateZombies } from './zombies';

export type * from './types';
export { createArena, isSolidAt, isSolidCell, setSolid } from './collision';
export { spawnBoss } from './boss';
export { generateBoss } from './bossGen';
export type { BossMod, BossSpec, BossTuning, BossWeapon, Chassis } from './bossGen';
export { spawnCrate } from './crates';
export { spawnPickup } from './drops';
export { spawnZombie } from './zombies';

/** Свежая изменяемая копия: панель настройки правит её на лету, симуляция читает каждый шаг */
export function loadTuning(): Tuning {
  return {
    player: structuredClone(playerJson) as PlayerTuning,
    weapons: structuredClone(weaponsJson),
    zombies: structuredClone(zombiesJson),
    drops: structuredClone(dropsJson),
    crates: structuredClone(cratesJson),
    boss: structuredClone(bossJson),
  };
}

export function createWorld(opts: {
  seed: number;
  arena: Arena;
  tuning: Tuning;
  playerX: number;
  playerY: number;
  /** по умолчанию — «норма» */
  difficulty?: Difficulty;
}): World {
  return {
    time: 0,
    arena: opts.arena,
    tuning: opts.tuning,
    rng: createRng(opts.seed),
    player: createPlayer(opts.tuning, opts.playerX, opts.playerY),
    decoy: null,
    zombies: [],
    bullets: [],
    spits: [],
    pickups: [],
    crates: [],
    grenades: [],
    props: [],
    slowZones: [],
    puddles: [],
    bosses: [],
    bossShots: [],
    bossMines: [],
    mods: noMods(),
    difficulty: opts.difficulty ?? DIFFICULTY.normal,
    events: [],
    zombieSpeedMul: 1,
    stats: { kills: 0, killsByCrowbar: 0, shotsFired: 0, damageTaken: 0, score: 0 },
    nextId: 1,
    bulletPool: [],
    spitPool: [],
    bossShotPool: [],
    bursts: [],
    grid: createGrid(opts.arena),
    flow: createFlow(opts.arena),
  };
}

export function step(world: World, input: Input, dt: number): void {
  world.events.length = 0;
  world.time += dt;
  if (world.decoy) stepDecoy(world, !!input.decoy, dt);
  updatePlayer(world, input, dt);
  updateBullets(world, dt);
  updateZombies(world, dt);
  updateBosses(world, dt);
  updateGrenades(world, dt);
  updateSpits(world, dt);
  updatePickups(world, dt);
  updatePuddles(world, dt);
  // толстяки этого шага лопаются в его конце: цепь (толстяк убил толстяка) догорает здесь же
  burstFatties(world);
  removeDeadZombies(world);
  removeDeadBosses(world);
}
