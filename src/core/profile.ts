import contracts from '../data/tuning/contracts.json';
import type { ContractKind } from '../systems/contracts';
import { readDaily, type DailyRecord } from './dailyRecord';
import { adoptAnonymousCityScores } from './cityScores';
import { isPlaceholderName, NAME_MAX, randomNickname, type NickLang } from './nickname';
import { adoptAnonymousScores } from './save';

export type GameMode = 'arena' | 'city';

/** Профиль игрока в этом браузере: имя, язык и накопленная статистика. Хранится в localStorage. */
export interface Profile {
  name: string;
  lang: 'ru' | 'en' | null; // null — язык берётся из браузера
  runs: number;
  kills: number;
  bestScore: number;
  bestLevel: number;
  /** режим, выбранный в меню в прошлый раз */
  mode: GameMode;
  /** «Города»: больше всего пройдено за поход и лучший счёт */
  bestCity: number;
  bestCityScore: number;
  lastPlayed: string;
  /** Печати за впервые выполненные поручения, хранятся на устройстве. */
  stamps?: ContractKind[];
  daily?: DailyRecord;
}

export const PROFILE_VERSION = 2;
const KEY = 'zombie-land.profile';

export function emptyProfile(): Profile {
  return { name: '', lang: null, runs: 0, kills: 0, bestScore: 0, bestLevel: 0, mode: 'arena', bestCity: 0, bestCityScore: 0, lastPlayed: '' };
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/**
 * Битый блоб или чужая версия → пустой профиль; поля читаются по одному, мусор заменяется нулём.
 * Версия 1 — тот же профиль без полей режима «Города»: они получают значения по умолчанию.
 */
export function migrateProfile(raw: unknown): Profile {
  if (typeof raw !== 'object' || raw === null) return emptyProfile();
  const b = raw as Record<string, unknown>;
  if (b.version !== PROFILE_VERSION && b.version !== 1) return emptyProfile();
  return {
    name: typeof b.name === 'string' ? b.name.slice(0, NAME_MAX) : '',
    lang: b.lang === 'ru' || b.lang === 'en' ? b.lang : null,
    runs: num(b.runs),
    kills: num(b.kills),
    bestScore: num(b.bestScore),
    bestLevel: num(b.bestLevel),
    mode: b.mode === 'city' ? 'city' : 'arena',
    bestCity: num(b.bestCity),
    bestCityScore: num(b.bestCityScore),
    daily: readDaily(b.daily),
    ...(Array.isArray(b.stamps)
      ? { stamps: (Object.keys(contracts.percent) as ContractKind[]).filter((kind) => (b.stamps as unknown[]).includes(kind)) }
      : {}),
    lastPlayed: typeof b.lastPlayed === 'string' ? b.lastPlayed : '',
  };
}

/** Язык страницы (?lang=) важнее языка браузера: на русской странице ник русский */
const browserLang = (): NickLang => {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : null;
  if (q === 'ru' || q === 'en') return q;
  return typeof navigator !== 'undefined' && (navigator.language ?? '').toLowerCase().startsWith('ru') ? 'ru' : 'en';
};

/** Пустое имя → случайный ник на языке игрока («Ржавый Прораб»), а не «Аноним» */
const withNick = (p: Profile): Profile =>
  isPlaceholderName(p.name) ? { ...p, name: randomNickname(p.lang ?? browserLang()) } : p;

/**
 * Профиль всегда с именем. Нового профиля ещё нет в хранилище — ник придуман, запишется с первым сохранением
 * (меню сохраняет его по «Играть»). Сохранённый профиль без имени или с «Аноним» получает ник сразу, и строки
 * локальных рекордов без имени — тот же ник.
 */
export function loadProfile(): Profile {
  try {
    if (typeof localStorage === 'undefined') return withNick(emptyProfile());
    const text = localStorage.getItem(KEY);
    if (text === null) return withNick(emptyProfile());
    const stored = migrateProfile(JSON.parse(text));
    if (!isPlaceholderName(stored.name)) return stored;
    const p = withNick(stored);
    saveProfile(p);
    adoptAnonymousScores(p.name);
    adoptAnonymousCityScores(p.name);
    return p;
  } catch {
    return withNick(emptyProfile());
  }
}

export function saveProfile(p: Profile): void {
  try {
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(KEY, JSON.stringify({ version: PROFILE_VERSION, ...p }));
  } catch {
    // не сохранилось: профиль живёт до конца сессии
  }
}

/** Итог забега в профиль. banked — доставлено, выплата за груз (0, если погиб). */
export function recordRun(p: Profile, r: { kills: number; level: number; banked: number; date: string }): Profile {
  return {
    ...p,
    runs: p.runs + 1,
    kills: p.kills + r.kills,
    bestScore: Math.max(p.bestScore, r.banked),
    bestLevel: Math.max(p.bestLevel, r.level),
    lastPlayed: r.date,
  };
}

/** Итог похода по городам: cities — сколько городов пройдено */
export function recordCityRun(p: Profile, r: { kills: number; cities: number; score: number; date: string }): Profile {
  return {
    ...p,
    runs: p.runs + 1,
    kills: p.kills + r.kills,
    bestCity: Math.max(p.bestCity, r.cities),
    bestCityScore: Math.max(p.bestCityScore, r.score),
    lastPlayed: r.date,
  };
}
