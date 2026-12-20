// Прокачка между городами: после босса — выбор 1 из 3 улучшений, действует до конца похода и складывается.
// Чистая логика, без Phaser. Числа — src/data/tuning/cityUpgrades.json; панель настройки правит этот же объект.
import { createRng } from '../core/rng';
import upgradesJson from '../data/tuning/cityUpgrades.json';
import { mixSeed } from './arenaGen/grid';
import { shuffle } from './cityGen/streets';
import type { Mods, PickupKind, Player } from './types';

export interface UpgradeDef {
  /** предел уровней: на пределе улучшение больше не предлагается */
  max: number;
  /** множители (или прибавки, см. ADDITIVE) за каждый уровень */
  mods?: Partial<Mods>;
  /** сколько здоровья добавить сразу при выборе */
  heal?: number;
  /** припасы у старта каждого города, за каждый уровень */
  kit?: PickupKind[];
}
export interface UpgradesTuning {
  offer: number;
  bank: Record<string, UpgradeDef>;
}
/** id → взятый уровень */
export type Upgrades = Record<string, number>;

export const UPGRADES = upgradesJson as UpgradesTuning;
/** поля Mods, которые складываются, а не умножаются */
const ADDITIVE: ReadonlySet<keyof Mods> = new Set([
  'maxHpAdd',
  'crowbarAmmoAdd',
  'crowbarGuard',
  'crowbarBlast',
  'magnet',
  'vampire',
]);
/** прибавки-шансы: в подписи — проценты */
const PERCENT: ReadonlySet<string> = new Set(['crowbarAmmoAdd', 'crowbarBlast']);

/** Можно ли ещё взять: улучшение есть в банке и не на пределе */
export function canTake(ups: Upgrades, id: string, T: UpgradesTuning = UPGRADES): boolean {
  const def = T.bank[id];
  return !!def && (ups[id] ?? 0) < def.max;
}

/**
 * Три разных улучшения на выбор после города level. Зависит только от сида похода и номера города:
 * тот же поход — те же предложения. На пределе — не предлагается; если доступных меньше трёх — сколько есть.
 */
export function offerUpgrades(seed: number, level: number, ups: Upgrades, T: UpgradesTuning = UPGRADES): string[] {
  const open = Object.keys(T.bank).filter((id) => canTake(ups, id, T));
  return shuffle(createRng(mixSeed(seed, level, 0x5ca1e)), open).slice(0, T.offer);
}

/** Берёт улучшение: уровень +1, здоровье — сразу. false — взять нельзя (нет такого или на пределе) */
export function takeUpgrade(ups: Upgrades, id: string, player: Player | null, T: UpgradesTuning = UPGRADES): boolean {
  if (!canTake(ups, id, T)) return false;
  ups[id] = (ups[id] ?? 0) + 1;
  const heal = T.bank[id].heal ?? 0;
  if (player && heal > 0) {
    // потолок подрастает сразу: иначе передышка nextCity срезала бы лечение до старого максимума
    player.hp += heal;
    player.maxHp = Math.max(player.maxHp, player.hp);
  }
  return true;
}

/** Набор правок Mods, times раз: множители перемножаются, прибавки складываются */
export function stackMods(out: Mods, mods: Partial<Mods>, times = 1): Mods {
  for (const k of Object.keys(mods) as (keyof Mods)[]) {
    const v = mods[k]!;
    if (ADDITIVE.has(k)) out[k] += v * times;
    else out[k] *= v ** times;
  }
  return out;
}

/** Слой прокачки поверх слоя сделок: вызывать после applyDeals, тот обнуляет Mods */
export function applyUpgrades(out: Mods, ups: Upgrades, T: UpgradesTuning = UPGRADES): Mods {
  for (const id of Object.keys(ups)) {
    const def = T.bank[id];
    const level = Math.min(ups[id], def?.max ?? 0);
    if (def?.mods && level > 0) stackMods(out, def.mods, level);
  }
  return out;
}

/**
 * Числа одного уровня для подписи карточки, по порядку полей mods: a, b.
 * Множитель → проценты (1.22 → 22, 0.78 → 22); шанс → проценты; здоровье и секунды — как есть.
 */
export function upgradeNumbers(id: string, T: UpgradesTuning = UPGRADES): Record<string, number> {
  const out: Record<string, number> = {};
  Object.entries(T.bank[id]?.mods ?? {}).forEach(([k, v], i) => {
    const n = PERCENT.has(k) ? v * 100 : ADDITIVE.has(k as keyof Mods) ? v : Math.abs(v - 1) * 100;
    out['ab'[i]] = Math.round(n * 100) / 100;
  });
  return out;
}

/** Припасы «Подъёмных» на этот город */
export function kitFor(ups: Upgrades, T: UpgradesTuning = UPGRADES): PickupKind[] {
  const out: PickupKind[] = [];
  for (const id of Object.keys(ups)) {
    const def = T.bank[id];
    if (!def?.kit) continue;
    for (let n = Math.min(ups[id], def.max); n > 0; n--) out.push(...def.kit);
  }
  return out;
}

/** «id:lvl,id:lvl» из адреса (отладка &ups=) → взятые улучшения; чужие id отбрасываются, уровни — в пределах */
export function parseUpgrades(text: string | null, T: UpgradesTuning = UPGRADES): Upgrades {
  const ups: Upgrades = {};
  for (const part of (text ?? '').split(',')) {
    const [id, lvl] = part.split(':');
    const def = T.bank[id?.trim()];
    if (!def) continue;
    const n = Math.max(1, Math.min(def.max, Math.floor(Number(lvl ?? 1)) || 1));
    ups[id.trim()] = n;
  }
  return ups;
}
