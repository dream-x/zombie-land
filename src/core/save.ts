import { isPlaceholderName, NAME_MAX } from './nickname';
import { isDebugRun } from './runGuard';

export { NAME_MAX };

export interface HighScore {
  score: number;
  level: number;
  date: string;
  /** имя из профиля; у рекордов до версии 2 — пустое */
  name: string;
}

export const SCHEMA_VERSION = 2;
const KEY = 'zombie-land.scores';
const MAX_SCORES = 10;

function isHighScore(v: unknown): v is HighScore {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return Number.isFinite(s.score) && Number.isFinite(s.level) && typeof s.date === 'string';
}

function top(scores: HighScore[]): HighScore[] {
  // сортировка устойчивая: при равном счёте более ранний рекорд остаётся выше
  return scores.sort((a, b) => b.score - a.score).slice(0, MAX_SCORES);
}

/** Незнакомая или старая версия, битый блоб → пустая таблица. Новая версия схемы = новая ветка здесь */
export function migrate(raw: unknown): HighScore[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const blob = raw as { version?: unknown; scores?: unknown };
  // версия 1 — те же рекорды без имени
  if ((blob.version !== SCHEMA_VERSION && blob.version !== 1) || !Array.isArray(blob.scores)) return [];
  return top(
    blob.scores.filter(isHighScore).map((s) => {
      const name = (s as { name?: unknown }).name;
      return {
        score: s.score,
        level: s.level,
        date: s.date,
        name: typeof name === 'string' ? name.slice(0, NAME_MAX) : '',
      };
    }),
  );
}

export function loadScores(): HighScore[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const text = localStorage.getItem(KEY);
    return text === null ? [] : migrate(JSON.parse(text));
  } catch {
    return []; // порталы и инкогнито могут запрещать localStorage
  }
}

/** Отладочный забег (src/core/runGuard.ts) — таблица как была бы, но ничего не пишется и не отправляется */
export function saveScore(s: HighScore): HighScore[] {
  const scores = top([...loadScores(), s]);
  if (isDebugRun()) return scores;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(KEY, JSON.stringify({ version: SCHEMA_VERSION, scores }));
    }
  } catch {
    // не сохранилось: таблица живёт у вызывающего до конца сессии
  }
  return scores;
}

/** Строки без имени (рекорды до версии 2, «Аноним») получают ник игрока; в сеть ничего не уходит */
export function adoptAnonymousScores(name: string): void {
  const scores = loadScores();
  if (!scores.some((s) => isPlaceholderName(s.name))) return;
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        version: SCHEMA_VERSION,
        scores: scores.map((s) => (isPlaceholderName(s.name) ? { ...s, name } : s)),
      }),
    );
  } catch {
    // не сохранилось: останутся пустые имена
  }
}
