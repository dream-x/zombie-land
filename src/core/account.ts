// Связь игры с аккаунтом на сайте. Сессию держит сервер (cookie zl_session, HttpOnly — скрипту не видна),
// поэтому сайт после входа оставляет в localStorage отметку «вошёл как …». Нет отметки — игра не ходит в сеть
// вовсе и работает целиком локально. Есть отметка — результаты забегов уходят в POST /api/scores;
// любой сбой молча означает «не отправлено», локальные рекорды пишутся как раньше.
import { NAME_MAX } from './nickname';

export interface AccountMark {
  id: string;
  name: string;
}

export type ScoreMode = 'arena' | 'city';
export interface ScoreEntry {
  mode: ScoreMode;
  score: number;
  level: number;
  meta?: Record<string, string | number>;
}
export type SendResult = 'sent' | 'not-sent';

export const ACCOUNT_KEY = 'zombie-land.account';
const VERSION = 1;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function loadAccount(): AccountMark | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(ACCOUNT_KEY);
    if (raw === null) return null;
    const b = JSON.parse(raw) as Record<string, unknown>;
    if (b.v !== VERSION || typeof b.id !== 'string' || !b.id) return null;
    return { id: b.id, name: typeof b.name === 'string' ? b.name.slice(0, NAME_MAX) : '' };
  } catch {
    return null;
  }
}

export function saveAccount(a: AccountMark): void {
  try {
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ v: VERSION, id: a.id, name: a.name.slice(0, NAME_MAX) }));
  } catch {
    // не сохранилось: игра просто не узнает о входе
  }
}

export function clearAccount(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // нечего чистить
  }
}

const defaultFetch = (): Fetch | null => (typeof fetch === 'function' ? (i, init) => fetch(i, init) : null);

/** Результат забега — в общую таблицу, если игрок вошёл. Никогда не бросает и не пишет в консоль. */
export async function reportScore(e: ScoreEntry, fetchImpl: Fetch | null = defaultFetch()): Promise<SendResult> {
  const account = loadAccount();
  if (!fetchImpl || !account) return 'not-sent';
  if (!Number.isFinite(e.score) || e.score <= 0) return 'not-sent';
  const body: ScoreEntry = { mode: e.mode, score: Math.round(e.score), level: Math.max(0, Math.round(e.level)) };
  if (e.meta) body.meta = e.meta;
  try {
    const res = await fetchImpl('/api/scores', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 401 && loadAccount()?.id === account.id) clearAccount(); // сессия истекла: игра снова локальная
    return res.ok ? 'sent' : 'not-sent';
  } catch {
    return 'not-sent';
  }
}

/**
 * Сверка отметки с сервером: сессия жива → свежее имя; сессии нет → отметка стирается.
 * Сервер недоступен → отметка остаётся как есть (null только если её не было).
 */
export async function refreshAccount(fetchImpl: Fetch | null = defaultFetch()): Promise<AccountMark | null> {
  const mark = loadAccount();
  if (!mark || !fetchImpl) return mark;
  try {
    const res = await fetchImpl('/api/me', { credentials: 'same-origin' });
    if (!res.ok) return mark;
    const data = (await res.json()) as { user?: { id?: unknown; name?: unknown } | null };
    const current = loadAccount();
    if (current?.id !== mark.id || current.name !== mark.name) return current;
    const u = data.user;
    if (!u || typeof u.id !== 'string') {
      clearAccount();
      return null;
    }
    const fresh = { id: u.id, name: typeof u.name === 'string' ? u.name : mark.name };
    saveAccount(fresh);
    return fresh;
  } catch {
    return mark;
  }
}
