// Тонкий клиент API сайта. Контракт: server/ (порт 8787; в разработке — прокси Vite /api → 127.0.0.1:8787).
// Каждый вызов возвращает результат, а не бросает: страница сама решает, что показать.
// Изменяющие запросы всегда идут с JSON-телом (сервер требует Content-Type: application/json и отклоняет лишние поля).
import type { Lang, Region } from './region';

export interface User {
  id: string;
  email: string;
  name: string;
  lang?: Lang;
  createdAt?: string | number;
  marketing?: boolean;
  /** документы обновились — нужно принять новые редакции (POST /api/me/consent) */
  needsConsent?: boolean;
}
export interface SiteConfig {
  region: Region;
  defaultLang: Lang;
  legal: { termsVersion: string; privacyVersion: string; cookiesVersion: string; pdVersion?: string | null };
  features: {
    scores?: boolean;
    modes?: string[];
    requiredConsents?: string[];
    marketingConsent?: boolean;
    deleteConfirm?: string;
    codeLength?: number;
    codeTtlSec?: number;
    nameMax?: number;
  } & Record<string, unknown>;
}
export interface Consent {
  terms: true;
  privacy: true;
  pd?: true;
  marketing?: boolean;
}
/** cookies — выбор в баннере: true — «Согласен», false — «Только необходимые» (пишется в журнал согласий) */
export type ConsentUpdate = { terms?: true; privacy?: true; pd?: true; marketing?: boolean; cookies?: boolean };
export type Mode = 'arena' | 'city';
export interface ScoreRow {
  rank: number;
  name: string;
  score: number;
  level: number;
  at: string;
  meta: Record<string, unknown>;
  me: boolean;
}
export interface Board {
  rows: ScoreRow[];
  /** место вошедшего игрока, если он есть в таблице (может быть ниже показанного топа) */
  me: { rank: number; score: number; level: number } | null;
}

export type ApiOk<T> = { ok: true; status: number; data: T };
/** extra — поля ошибки сервера: missing, retryAfter, attemptsLeft, max */
export type ApiFail = { ok: false; status: number; code: string; message: string; extra: Record<string, unknown> };
export type ApiResult<T> = ApiOk<T> | ApiFail;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Код «сервера нет»: сеть, прокси без сервера (502–504) или статический хостинг без API (404 не-JSON) */
export const UNAVAILABLE = 'unavailable';

export function createApi(fetchImpl: FetchLike = (i, init) => fetch(i, init), base = '/api') {
  async function call<T>(method: string, path: string, body?: Record<string, unknown>): Promise<ApiResult<T>> {
    const mutating = method !== 'GET';
    let res: Response;
    try {
      res = await fetchImpl(base + path, {
        method,
        credentials: 'same-origin',
        headers: mutating ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
        body: mutating ? JSON.stringify(body ?? {}) : undefined,
      });
    } catch {
      return { ok: false, status: 0, code: UNAVAILABLE, message: 'network error', extra: {} };
    }
    let data: unknown = null;
    let json = true;
    try {
      const raw = await res.text();
      data = raw ? JSON.parse(raw) : null;
    } catch {
      json = false;
    }
    if (res.ok && json) return { ok: true, status: res.status, data: data as T };
    const err = (data as { error?: Record<string, unknown> } | null)?.error;
    if (err && typeof err.code === 'string') {
      const { code, message, ...extra } = err;
      return { ok: false, status: res.status, code, message: typeof message === 'string' ? message : '', extra };
    }
    const down = !json || res.status >= 502;
    return { ok: false, status: res.status, code: down ? UNAVAILABLE : `http_${res.status}`, message: res.statusText, extra: {} };
  }

  return {
    config: () => call<SiteConfig>('GET', '/config'),
    requestCode: (email: string, lang: Lang, consent: Consent) =>
      call<{ ok: true }>('POST', '/auth/request', { email, lang, consent }),
    verify: (email: string, code: string) => call<{ user: User }>('POST', '/auth/verify', { email, code }),
    logout: () => call<{ ok: true }>('POST', '/auth/logout'),
    me: () => call<{ user: User | null; region?: Region }>('GET', '/me'),
    rename: (name: string) => call<{ user: User }>('PATCH', '/me', { name }),
    consent: (c: ConsentUpdate) => call<{ user: User }>('POST', '/me/consent', c),
    exportData: () => call<unknown>('GET', '/me/export'),
    /** удаление подтверждается повторным вводом email аккаунта */
    deleteAccount: (email: string) => call<Record<string, unknown>>('DELETE', '/me', { email }),
    scores: async (mode: Mode, limit = 20): Promise<ApiResult<Board>> => {
      const r = await call<unknown>('GET', `/scores?mode=${mode}&limit=${limit}`);
      return r.ok ? { ...r, data: normalizeBoard(r.data) } : r;
    },
    submitScore: (s: { mode: Mode; score: number; level: number; meta?: Record<string, string | number | boolean> }) =>
      call<{ ok: boolean; improved?: boolean; best?: unknown }>('POST', '/scores', s),
  };
}
export type Api = ReturnType<typeof createApi>;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Таблица в одном виде: { scores, me } по контракту; на всякий случай понимает и голый массив */
export function normalizeBoard(data: unknown): Board {
  const box = data as Record<string, unknown> | null;
  const list = Array.isArray(data) ? data : box?.scores;
  const rows = !Array.isArray(list)
    ? []
    : list
        .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
        .map((r, i) => ({
          rank: num(r.rank) || i + 1,
          name: typeof r.name === 'string' ? r.name : '',
          score: num(r.score),
          level: num(r.level),
          at: typeof r.at === 'number' ? new Date(r.at).toISOString() : typeof r.at === 'string' ? r.at : '',
          meta: typeof r.meta === 'object' && r.meta !== null ? (r.meta as Record<string, unknown>) : {},
          me: r.me === true,
        }));
  const m = box?.me as Record<string, unknown> | null | undefined;
  const me = m && typeof m === 'object' && num(m.rank) > 0 ? { rank: num(m.rank), score: num(m.score), level: num(m.level) } : null;
  return { rows, me };
}

/** Имя поля согласия у сервера → поле формы ('personalData' и 'pd' — одно и то же) */
export const consentField = (s: string): 'terms' | 'privacy' | 'pd' | null =>
  s === 'terms' || s === 'privacy' ? s : s === 'pd' || s === 'personalData' ? 'pd' : null;

/** Код из письма: пробелы и дефисы при вставке убираются */
export const cleanCode = (raw: string): string => raw.replace(/[\s-]/g, '');
export const isCode = (s: string, length = 6): boolean => new RegExp(`^\\d{${length}}$`).test(s);
/** Проверка формы перед отправкой; окончательно решает сервер */
export const isEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;
