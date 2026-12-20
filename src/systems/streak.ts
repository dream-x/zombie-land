// Серия убийств: каждое убийство поднимает множитель очков на 1 до потолка, пауза без убийств — сброс к ×1.
// Общая для «Арены» и «Городов». Числа — src/data/tuning/streak.json; панель настройки правит этот же объект.
import streakJson from '../data/tuning/streak.json';

export type StreakTuning = typeof streakJson;
export const STREAK: StreakTuning = streakJson;

export interface Streak {
  /** множитель, по которому засчитается следующее убийство */
  mult: number;
  /** с до сброса к ×1 */
  timer: number;
}

export function createStreak(): Streak {
  return { mult: 1, timer: 0 };
}

/** Раз в шаг до подсчёта очков: серия гаснет без убийств */
export function tickStreak(s: Streak, dt: number): void {
  if (s.timer <= 0) return;
  s.timer -= dt;
  if (s.timer <= 0) s.mult = 1;
}

/** Убийство: множитель этого убийства; серия растёт и снова ждёт window с */
export function streakKill(s: Streak, T: StreakTuning = STREAK): number {
  const m = s.mult;
  s.mult = Math.min(T.max, s.mult + 1);
  s.timer = T.window;
  return m;
}
