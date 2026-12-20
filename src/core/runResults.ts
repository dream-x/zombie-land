import type { ContractKind } from '../systems/contracts';
import { dailyBest, readDaily } from './dailyRecord';
import { reportScore } from './account';
import { loadCityScores, saveCityScore, type CityScore } from './cityScores';
import { loadProfile, recordCityRun, recordRun, saveProfile } from './profile';
import { isDebugRun } from './runGuard';
import { loadScores, saveScore, type HighScore } from './save';

interface Result {
  kills: number;
  score: number;
  level: number;
}

/** Вызывается один раз при завершении забега, до задержки показа итогов. */
export function finishArena({ kills, score, level }: Result): HighScore[] {
  const profile = loadProfile();
  const date = new Date().toISOString();
  const scores = score > 0 ? saveScore({ name: profile.name, score, level, date }) : loadScores();
  if (!isDebugRun()) {
    saveProfile(recordRun(profile, { kills, level, banked: score, date }));
    if (score > 0) void reportScore({ mode: 'arena', score, level });
  }
  return scores;
}

export function finishCity({
  kills,
  level,
  score,
  cities,
  city,
}: Result & { cities: number; city: string }): CityScore[] {
  const profile = loadProfile();
  const date = new Date().toISOString();
  const scores = score > 0 ? saveCityScore({ name: profile.name, score, cities, city, date }) : loadCityScores();
  if (!isDebugRun()) {
    saveProfile(recordCityRun(profile, { kills, cities, score, date }));
    if (score > 0) void reportScore({ mode: 'city', score, level, meta: { cleared: cities, city } });
  }
  return scores;
}

/** Печать остаётся за уже вручённую посылку, даже если следующий рейс прервётся. */
export function collectStamp(kind: ContractKind): boolean {
  if (isDebugRun()) return false;
  const profile = loadProfile();
  if (profile.stamps?.includes(kind)) return false;
  saveProfile({ ...profile, stamps: [...(profile.stamps ?? []), kind] });
  return true;
}

export function finishDaily(date: string, seconds: number, met: boolean) {
  const ms = Math.round(seconds * 1000);
  const p = loadProfile();
  const previous = dailyBest(p.daily, date);
  const practice = isDebugRun();
  const improved =
    met &&
    !practice &&
    !!readDaily({ date, ms }) &&
    (!p.daily || p.daily.date < date || (previous !== undefined && ms < previous));
  if (improved) saveProfile({ ...p, daily: { date, ms } });
  return { date, ms, met, practice, improved, best: improved ? ms : previous };
}

export type DailyResult = ReturnType<typeof finishDaily>;
