import { createRng } from '../core/rng';
import bossJson from '../data/tuning/boss.json';

export type Chassis = 'brute' | 'crawler' | 'truck' | 'cyborg';
export type BossWeapon = 'charge' | 'barrage' | 'shockwave' | 'summon' | 'flame' | 'mines';
export type BossMod = 'armored' | 'enrage' | 'split' | 'regen';
export type BossTuning = typeof bossJson;

export interface BossSpec {
  seed: number;
  level: number;
  chassis: Chassis;
  /** 1 на уровнях 1–2, 2 с уровня 3, 3 с уровня 6; первое — основное */
  weapons: BossWeapon[];
  /** с уровня 2 */
  mod: BossMod | null;
  hp: number;
  speed: number;
  radius: number;
  contactDamage: number;
  score: number;
}

/** Порядок фиксирован: от него зависит, что выпадет на одно и то же число RNG */
export const CHASSIS: readonly Chassis[] = ['brute', 'crawler', 'truck', 'cyborg'];
export const BOSS_WEAPONS: readonly BossWeapon[] = ['charge', 'barrage', 'shockwave', 'summon', 'flame', 'mines'];
export const BOSS_MODS: readonly BossMod[] = ['armored', 'enrage', 'split', 'regen'];

export const weaponCount = (level: number): number => (level >= 6 ? 3 : level >= 3 ? 2 : 1);

const sameSet = (a: readonly BossWeapon[], b: readonly BossWeapon[]): boolean =>
  a.length === b.length && a.every((w) => b.includes(w));

/**
 * Состав зависит только от сида, сила — от уровня: один сид на разных уровнях — тот же босс, но толще
 * и с бо́льшим числом оружия. prev — босс прошлого города: его шасси и основной набор оружия не повторяются.
 */
export function generateBoss(seed: number, level: number, prev?: BossSpec, tuning: BossTuning = bossJson): BossSpec {
  const rng = createRng(seed);
  const lvl = Math.max(1, Math.floor(level));
  const chassis = rng.pick(CHASSIS.filter((c) => c !== prev?.chassis));

  // полная перестановка оружия: первые n — набор, так наборы одного сида вложены друг в друга по уровням
  const order = [...BOSS_WEAPONS];
  for (let i = order.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const n = weaponCount(lvl);
  if (prev) {
    // основное оружие — не как у прошлого; набор целиком — тоже не тот же
    if (order[0] === prev.weapons[0]) order.push(order.shift()!);
    if (sameSet(order.slice(0, n), prev.weapons)) [order[n - 1], order[n]] = [order[n], order[n - 1]];
  }
  const weapons = order.slice(0, n);
  const modRoll = rng.pick(BOSS_MODS);
  const mod = lvl >= 2 ? modRoll : null;

  const s = tuning.scale;
  const c = tuning.chassis[chassis];
  const up = lvl - 1;
  return {
    seed,
    level: lvl,
    chassis,
    weapons,
    mod,
    hp: Math.round(s.hpBase * Math.pow(s.hpGrowth, up) * c.hpMul),
    speed: c.speed * (1 + s.speedPerLevel * up),
    radius: c.radius,
    contactDamage: Math.round(c.contactDamage * (1 + s.damagePerLevel * up)),
    score: Math.round(s.scoreBase + s.scorePerLevel * up),
  };
}
