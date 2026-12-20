import { createRng } from '../core/rng';
import dealsJson from '../data/tuning/deals.json';
import type { Mods } from './types';

export interface DealsTuning {
  /** с какого расстояния до автомата показывается плашка, px */
  radius: number;
  /** id сделки → её множители (бонус и подвох вместе) */
  pool: Record<string, Partial<Mods>>;
}

/** Автомат уровня: одна сделка; id === null — предлагать нечего (все уже взяты) */
export interface DealOffer {
  x: number;
  y: number;
  id: string | null;
  taken: boolean;
}

export function loadDealsTuning(): DealsTuning {
  return structuredClone(dealsJson);
}

export function noMods(): Mods {
  return {
    shotgunPellets: 1,
    shotgunCooldown: 1,
    playerSpeed: 1,
    maxHpAdd: 0,
    scoreMul: 1,
    medkitHeal: 1,
    crowbarDamage: 1,
    ammoPickup: 1,
    uziPickup: 1,
    zombieSpeed: 1,
    crowbarRange: 1,
    crowbarArc: 1,
    uziMaxAmmo: 1,
    crowbarAmmoAdd: 0,
    crowbarGuard: 0,
    crowbarBlast: 0,
    spitRange: 1,
    magnet: 0,
    vampire: 0,
  };
}

/** Пересчитывает слой с нуля из списка взятых сделок: tuning не трогает, новый забег — снова единицы */
export function applyDeals(out: Mods, taken: readonly string[], tuning: DealsTuning): Mods {
  Object.assign(out, noMods());
  for (const id of taken) {
    const mods = tuning.pool[id];
    if (!mods) continue;
    for (const k of Object.keys(mods) as (keyof Mods)[]) {
      const v = mods[k];
      if (v === undefined) continue;
      if (k === 'maxHpAdd') out[k] += v;
      else out[k] *= v;
    }
  }
  return out;
}

/** Сделка автомата — от сида и уровня, без повтора уже взятых */
export function createOffer(
  pos: { x: number; y: number },
  seed: number,
  level: number,
  taken: readonly string[],
  tuning: DealsTuning,
): DealOffer {
  const left = Object.keys(tuning.pool).filter((id) => !taken.includes(id));
  const rng = createRng((Math.imul(seed, 0x27d4eb2f) ^ Math.imul(level, 0x165667b1)) >>> 0);
  return { x: pos.x, y: pos.y, id: left.length ? rng.pick(left) : null, taken: false };
}

export function offerInRange(offer: DealOffer, p: { x: number; y: number }, tuning: DealsTuning): boolean {
  if (offer.id === null || offer.taken) return false;
  const dx = p.x - offer.x;
  const dy = p.y - offer.y;
  return dx * dx + dy * dy <= tuning.radius * tuning.radius;
}

/** true — сделка взята и дописана в taken (Run.deals) */
export function acceptDeal(offer: DealOffer, taken: string[]): boolean {
  if (offer.id === null || offer.taken || taken.includes(offer.id)) return false;
  offer.taken = true;
  taken.push(offer.id);
  return true;
}
