// Груз курьера: сохранность в рюкзаке, 0..1. Удары по игроку мнут груз, в спину (в рюкзак) — сильнее.
// Оплата за доставку = «к оплате» × сохранность в целых процентах; от intactAt — премия за сохранность.
// Числа — src/data/tuning/cargo.json:
//   share      — процентов сохранности за единицу урона спереди и сбоку (0.12: шаркун 10 → −1,2%, толстяк 25 → −3%); больше — груз хрупче
//   backMul    — во сколько раз сильнее мнёт удар в спину (3: шаркун сзади → −3,6%, толстяк → −9%); 1 — сторона не важна
//   backArcDeg — ширина «спины»: конус позади взгляда, градусы (120 = ±60° от затылка)
//   min        — ниже не мнётся: мятый груз всё равно примут по уценке; 0 — можно смять в ноль
//   intactAt / intactMul — с какой сохранности премия и во сколько раз она поднимает оплату
import cargoJson from '../data/tuning/cargo.json';
import type { World } from './types';

export type CargoTuning = typeof cargoJson;
/** Панель настройки правит этот же объект */
export const CARGO: CargoTuning = cargoJson;

/** Груз помят: на сколько (доля), в спину ли, сколько осталось (доля) */
export interface CargoHit {
  type: 'cargoHit';
  loss: number;
  back: boolean;
  cargo: number;
}

/**
 * Удар по игроку в (px, py) со взглядом angle пришёл из (sx, sy): сколько сохранности теряет груз.
 * Спина — конус backArcDeg позади взгляда: рюкзак там.
 */
export function cargoLoss(
  dmg: number,
  px: number,
  py: number,
  angle: number,
  sx: number,
  sy: number,
  T: CargoTuning = CARGO,
): { loss: number; back: boolean } {
  const dx = sx - px;
  const dy = sy - py;
  const d = Math.sqrt(dx * dx + dy * dy);
  const back =
    d > 1e-6 && (Math.cos(angle) * dx + Math.sin(angle) * dy) / d < -Math.cos((T.backArcDeg * Math.PI) / 360);
  return { loss: (Math.max(0, dmg) * T.share * (back ? T.backMul : 1)) / 100, back };
}

/** Сохранность в целых процентах, как в HUD: по ней же считается оплата и премия */
export function cargoPct(cargo: number): number {
  return Math.max(0, Math.min(100, Math.floor(cargo * 100 + 1e-6)));
}

/** Премия за сохранность: от intactAt в процентах HUD */
export function cargoIntact(cargo: number, T: CargoTuning = CARGO): boolean {
  return cargoPct(cargo) >= Math.round(T.intactAt * 100);
}

/** Оплата за доставку: 4 200 × 87% = 3 654; от 90% — ещё ×1.25 (4 200 × 95% × 1.25 = 4 988) */
export function deliveryPay(stake: number, cargo: number, T: CargoTuning = CARGO): number {
  return Math.round((stake * cargoPct(cargo) * (cargoIntact(cargo, T) ? T.intactMul : 1)) / 100);
}

/**
 * Раз в шаг ПОСЛЕ шага мира: удары этого шага (playerHurt) мнут груз. Возвращает новую сохранность.
 * Ниже min не опускается; выше, чем было, не поднимается.
 */
export function stepCargo(
  cargo: number,
  world: World,
  out: { push(e: CargoHit): unknown },
  T: CargoTuning = CARGO,
): number {
  const p = world.player;
  for (const e of world.events) {
    if (e.type !== 'playerHurt') continue;
    const { loss, back } = cargoLoss(e.dmg, p.x, p.y, p.angle, e.x, e.y, T);
    if (loss <= 0) continue;
    const next = Math.min(cargo, Math.max(T.min, cargo - loss));
    if (next >= cargo) continue;
    out.push({ type: 'cargoHit', loss: cargo - next, back, cargo: next });
    cargo = next;
  }
  return cargo;
}
