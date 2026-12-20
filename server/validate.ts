import { domainToASCII } from 'node:url';
import { looksLikeEmail } from '../src/core/nickname.ts';
import type { Config, ConsentDoc, Lang } from './config.ts';
import { ApiError, badRequest, isPlainObject } from './http.ts';

export const MODES = ['arena', 'city'] as const;
export type Mode = (typeof MODES)[number];

/** Лишние поля — ошибка: опечатка клиента не должна молча теряться */
export function onlyKeys(obj: Record<string, unknown>, allowed: readonly string[], where = 'body'): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) throw badRequest(`Unknown field "${k}" in ${where}`, k);
  }
}

/** Адрес приводится к виду для хранения: нижний регистр, домен в punycode. Локальная часть — только ASCII */
export function parseEmail(v: unknown): string {
  const bad = () => new ApiError(400, 'invalid_email', 'Enter a valid email address', { field: 'email' });
  if (typeof v !== 'string') throw bad();
  const s = v.trim().normalize('NFC');
  if (s.length > 254) throw bad();
  const at = s.lastIndexOf('@');
  if (at <= 0 || at === s.length - 1) throw bad();
  const local = s.slice(0, at);
  if (local.length > 64 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || /^\.|\.$|\.\./.test(local)) throw bad();
  const domain = domainToASCII(s.slice(at + 1).toLowerCase());
  if (!domain || domain.length > 253 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw bad();
  if (domain.split('.').some((label) => label.length > 63 || label.startsWith('-') || label.endsWith('-'))) throw bad();
  return `${local.toLowerCase()}@${domain}`;
}

export function parseLang(v: unknown, fallback: Lang): Lang {
  if (v === undefined) return fallback;
  if (v === 'ru' || v === 'en') return v;
  throw badRequest('lang must be "ru" or "en"', 'lang');
}

/** Управляющие, форматирующие (невидимые, смена направления текста) и разделители строк */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}]/u;

export function parseName(v: unknown, max: number): string {
  const bad = (message: string) => new ApiError(400, 'invalid_name', message, { field: 'name', max });
  if (typeof v !== 'string') throw bad('Name must be a string');
  const s = v.normalize('NFC').trim().replace(/\s+/g, ' ');
  const len = [...s].length;
  if (len < 1 || len > max) throw bad(`Name must be 1–${max} characters`);
  if (INVISIBLE.test(s)) throw bad('Name contains invisible or control characters');
  if (/[<>"'`&\\]/.test(s)) throw bad('Name contains forbidden characters');
  // имя видят все: адрес почты в нём — почти наверняка ошибка игрока
  if (looksLikeEmail(s)) {
    throw new ApiError(400, 'name_is_email', 'Name must not be an email address', { field: 'name' });
  }
  return s;
}

export interface ConsentInput {
  terms: boolean;
  privacy: boolean;
  pd: boolean;
  marketing: boolean;
}

const CONSENT_KEYS: readonly ConsentDoc[] = ['terms', 'privacy', 'pd', 'marketing'];

/**
 * Согласия при запросе кода. Обязательные для региона должны быть строго true (не "true" и не 1),
 * marketing — только по отдельной галочке. pd в регионе intl игнорируется.
 */
export function parseConsent(v: unknown, config: Config): ConsentInput {
  if (!isPlainObject(v)) throw consentRequired(config.requiredConsents);
  onlyKeys(v, CONSENT_KEYS, 'consent');
  for (const k of CONSENT_KEYS) {
    if (v[k] !== undefined && typeof v[k] !== 'boolean') throw badRequest(`consent.${k} must be a boolean`, k);
  }
  const missing = config.requiredConsents.filter((k) => v[k] !== true);
  if (missing.length > 0) throw consentRequired(missing);
  return {
    terms: v.terms === true,
    privacy: v.privacy === true,
    pd: config.region === 'ru' && v.pd === true,
    marketing: v.marketing === true,
  };
}

function consentRequired(missing: readonly ConsentDoc[]) {
  return new ApiError(400, 'consent_required', 'Required consents are missing', { missing });
}

export function parseMode(v: unknown): Mode {
  if (typeof v === 'string' && (MODES as readonly string[]).includes(v)) return v as Mode;
  throw new ApiError(400, 'invalid_mode', 'mode must be "arena" or "city"', { field: 'mode' });
}

export function parseInt0(v: unknown, field: string, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max) {
    throw new ApiError(400, 'invalid_score', `${field} must be an integer from 0 to ${max}`, { field });
  }
  return v;
}

/**
 * meta — плоский объект подробностей забега (город, убийства…): до 8 ключей, значения — конечные числа,
 * булевы или строки до 32 знаков без управляющих символов и < >. Хранится строкой JSON, видна в таблице.
 */
export function parseMeta(v: unknown, maxBytes: number): string | null {
  if (v === undefined || v === null) return null;
  const bad = (message: string) => new ApiError(400, 'invalid_score', message, { field: 'meta' });
  if (!isPlainObject(v)) throw bad('meta must be an object');
  const keys = Object.keys(v);
  if (keys.length > 8) throw bad('meta has more than 8 fields');
  for (const k of keys) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(k)) throw bad(`meta key "${k.slice(0, 24)}" is not allowed`);
    const x = v[k];
    if (typeof x === 'number' ? !Number.isFinite(x) : typeof x === 'string' ? !metaString(x) : typeof x !== 'boolean') {
      throw bad(`meta.${k} must be a finite number, boolean or short plain string`);
    }
  }
  const json = JSON.stringify(v);
  if (Buffer.byteLength(json) > maxBytes) throw bad(`meta is larger than ${maxBytes} bytes`);
  return keys.length === 0 ? null : json;
}

function metaString(s: string): boolean {
  return [...s].length <= 32 && !INVISIBLE.test(s) && !/[<>]/.test(s);
}
