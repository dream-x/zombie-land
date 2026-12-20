import { isPlaceholderName, NAME_MAX } from './nickname';
import { isDebugRun } from './runGuard';

/** Строка доски почёта режима «Города» */
export interface CityScore {
  name: string;
  score: number;
  /** сколько городов пройдено (боссов убито) */
  cities: number;
  /** название города, где поход кончился */
  city: string;
  date: string;
}

export const CITY_SCHEMA_VERSION = 1;
const KEY = 'zombie-land.cityScores';
const MAX_SCORES = 10;
const CITY_MAX = 24;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Незнакомая версия или битый блоб → пустая таблица; строки читаются по полю, мусорные отбрасываются */
export function migrateCityScores(raw: unknown): CityScore[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const blob = raw as { version?: unknown; scores?: unknown };
  if (blob.version !== CITY_SCHEMA_VERSION || !Array.isArray(blob.scores)) return [];
  const out: CityScore[] = [];
  for (const v of blob.scores as unknown[]) {
    if (typeof v !== 'object' || v === null) continue;
    const s = v as Record<string, unknown>;
    if (!num(s.score) || !num(s.cities) || typeof s.date !== 'string') continue;
    out.push({
      name: typeof s.name === 'string' ? s.name.slice(0, NAME_MAX) : '',
      score: s.score,
      cities: Math.floor(s.cities),
      city: typeof s.city === 'string' ? s.city.slice(0, CITY_MAX) : '',
      date: s.date,
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, MAX_SCORES);
}

export function loadCityScores(): CityScore[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const text = localStorage.getItem(KEY);
    return text === null ? [] : migrateCityScores(JSON.parse(text));
  } catch {
    return []; // порталы и инкогнито могут запрещать localStorage
  }
}

/** Отладочный поход (src/core/runGuard.ts) — таблица как была бы, но ничего не пишется и не отправляется */
export function saveCityScore(s: CityScore): CityScore[] {
  const scores = [...loadCityScores(), s].sort((a, b) => b.score - a.score).slice(0, MAX_SCORES);
  if (isDebugRun()) return scores;
  try {
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(KEY, JSON.stringify({ version: CITY_SCHEMA_VERSION, scores }));
  } catch {
    // не сохранилось: таблица живёт у вызывающего до конца сессии
  }
  return scores;
}

/** Строки без имени («Аноним») получают ник игрока; в сеть ничего не уходит */
export function adoptAnonymousCityScores(name: string): void {
  const scores = loadCityScores();
  if (!scores.some((s) => isPlaceholderName(s.name))) return;
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        version: CITY_SCHEMA_VERSION,
        scores: scores.map((s) => (isPlaceholderName(s.name) ? { ...s, name } : s)),
      }),
    );
  } catch {
    // не сохранилось: останутся пустые имена
  }
}
