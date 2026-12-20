import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { MAX_LEVEL } from '../src/core/scoreLimits.ts';
import { NAME_MAX } from '../src/core/nickname.ts';

export type Region = 'ru' | 'intl';
export type Lang = 'ru' | 'en';
/**
 * pd — отдельное согласие на обработку персональных данных (только регион ru);
 * cookies — выбор в баннере cookie: granted = «Согласен», 0 — «Только необходимые»
 */
export type ConsentDoc = 'terms' | 'privacy' | 'pd' | 'marketing' | 'cookies';

export interface Legal {
  termsVersion: string;
  privacyVersion: string;
  cookiesVersion: string;
  /** null — регион не спрашивает отдельного согласия на обработку ПДн */
  pdVersion: string | null;
}

interface RegionPreset {
  defaultLang: Lang;
  legal: Legal;
  requiredConsents: ConsentDoc[];
  /** сколько дней IP лежит в журнале согласий, потом обнуляется (запись остаётся) */
  consentIpDays: number;
}

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * Что зависит от региона. Версия документа — дата редакции, меняется вместе с текстом на сайте.
 * IP в журнале согласий: 30 дней хватает разобрать злоупотребление (массовые регистрации, спор о согласии
 * сразу после входа); дальше доказательство согласия — время, версии документов и то, что код из письма
 * был введён (владение ящиком), IP для этого не нужен. Срок для ru — вопрос к юристу (см. README).
 */
export const REGIONS: Record<Region, RegionPreset> = {
  intl: {
    defaultLang: 'en',
    legal: { termsVersion: '2026-11-14', privacyVersion: '2026-11-14', cookiesVersion: '2026-11-15', pdVersion: null },
    requiredConsents: ['terms', 'privacy'],
    consentIpDays: 30,
  },
  ru: {
    defaultLang: 'ru',
    legal: {
      termsVersion: '2026-11-14',
      privacyVersion: '2026-11-14',
      cookiesVersion: '2026-11-15',
      pdVersion: '2026-11-14',
    },
    requiredConsents: ['terms', 'privacy', 'pd'],
    consentIpDays: 30,
  },
};

/** Пределы и частоты — не секреты и не зависят от окружения */
export const LIMITS = {
  bodyBytes: 8 * 1024,
  codeTtlMs: 10 * 60_000,
  codeMaxAttempts: 5,
  /** письма с кодом на один адрес */
  mailGapMs: 60_000,
  mailPerAddressHour: 5,
  /** сверх ТЗ: ограничивает перебор кода на один адрес до 50 попыток в сутки */
  mailPerAddressDay: 10,
  mailPerIpHour: 20,
  /** писем с кодом на весь сервер: ботнет с тысячей адресов не испортит репутацию отправителя (но может на час закрыть вход) */
  mailPerHourTotal: 200,
  /** запросов к /api с одного IP (IPv6 — с одной подсети /64) в минуту; /api/health не считается */
  apiPerIpMinute: 120,
  /** сколько разных IP помнит счётчик; больше — забываются старые окна */
  apiRateKeys: 50_000,
  /** записей в журнал согласий от одного игрока за сутки (рассылка вкл/выкл, выбор cookie): журнал не раздуть */
  consentPerUserDay: 30,
  /** один предел на сервере, сайте и в игре (src/core/nickname.ts) */
  nameMax: NAME_MAX,
  scoreGapMs: 10_000,
  levelMax: MAX_LEVEL,
  /** последних результатов на игрока и режим */
  scoreHistory: 20,
  metaBytes: 512,
  topDefault: 20,
  topMax: 100,
  sessionsPerUser: 10,
};

export type Limits = typeof LIMITS;

export interface Config {
  region: Region;
  production: boolean;
  port: number;
  host: string;
  defaultLang: Lang;
  legal: Legal;
  requiredConsents: ConsentDoc[];
  consentIpDays: number;
  databasePath: string;
  /** разрешённые Origin для изменяющих запросов; первый — адрес сайта в письмах */
  origins: string[];
  sessionDays: number;
  /** ключ HMAC для хешей кодов, адресов и IP */
  secret: string;
  trustProxy: boolean;
  /** каталог готовой сборки; null — статику не отдаём */
  staticDir: string | null;
  inbound?: { apiKey: string; secret: string; to: string };
  mail: {
    mode: 'outbox' | 'smtp';
    from: string;
    outboxDir: string;
    /** код и в теме письма (виден в уведомлении на заблокированном экране), а не только в тексте */
    codeInSubject: boolean;
    smtp: {
      host: string;
      port: number;
      secure: 'tls' | 'starttls' | 'none';
      user: string;
      pass: string;
      /** PEM-файл своего CA в дополнение к системным (локальный тестовый сервер); проверка не отключается */
      caFile: string;
      /** предел на всё письмо: соединение, TLS, команды */
      timeoutMs: number;
    };
  };
  limits: Limits;
}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env): Config {
  const region = env.REGION || 'intl';
  if (region !== 'ru' && region !== 'intl') throw new Error(`REGION must be "ru" or "intl", got "${region}"`);
  const preset = REGIONS[region];
  const production = env.NODE_ENV === 'production';
  const port = int(env, 'PORT', 8787);

  const origins = (env.PUBLIC_ORIGIN ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const o of origins) {
    if (!/^https?:\/\/[^/\s]+$/.test(o)) throw new Error(`PUBLIC_ORIGIN: "${o}" must look like https://example.com`);
  }
  if (production && origins.length === 0) throw new Error('PUBLIC_ORIGIN is required in production');
  if (!production) {
    // разработка: Vite (5173), vite preview (4173) и сам сервер
    for (const host of ['localhost', '127.0.0.1']) {
      for (const p of [5173, 4173, port]) {
        const o = `http://${host}:${p}`;
        if (!origins.includes(o)) origins.push(o);
      }
    }
  }

  const secret = env.SECRET_KEY ?? '';
  if (production && !secret) throw new Error('SECRET_KEY is required in production (openssl rand -hex 32)');
  if (secret && secret.length < 32) throw new Error('SECRET_KEY must be at least 32 characters');

  const mode = env.MAIL_MODE || 'outbox';
  if (mode !== 'outbox' && mode !== 'smtp') throw new Error('MAIL_MODE must be "outbox" or "smtp"');
  // Локальные HTTPS-тесты явно выбирают файловую почту на loopback.
  const localOutbox =
    env.TEST_OUTBOX === '1' && env.MAIL_MODE === 'outbox' && ['127.0.0.1', '::1'].includes(env.HOST ?? '');
  if (production && !localOutbox) {
    if (mode !== 'smtp') throw new Error('Production requires MAIL_MODE=smtp');
    if (!env.SMTP_HOST?.trim()) throw new Error('Production requires SMTP_HOST');
    if (!env.MAIL_FROM?.trim()) throw new Error('Production requires MAIL_FROM');
  }
  const secure = env.SMTP_SECURE || 'tls';
  if (secure !== 'tls' && secure !== 'starttls' && secure !== 'none') {
    throw new Error('SMTP_SECURE must be "tls" (port 465), "starttls" (587) or "none" (local testing only)');
  }
  if (secure === 'none' && production) throw new Error('SMTP_SECURE=none is not allowed in production');
  // без шифрования пароль SMTP идёт открытым текстом — только до сервера на этой же машине
  if (secure === 'none' && mode === 'smtp' && !['localhost', '127.0.0.1', '::1'].includes(env.SMTP_HOST ?? '')) {
    throw new Error('SMTP_SECURE=none is only for a test server on localhost / 127.0.0.1 / ::1');
  }
  const codeInSubject = env.MAIL_CODE_IN_SUBJECT ?? '1';
  if (codeInSubject !== '0' && codeInSubject !== '1') throw new Error('MAIL_CODE_IN_SUBJECT must be 0 or 1');

  let inbound: Config['inbound'];
  if (env.RESEND_WEBHOOK_SECRET || env.AUTHOR_FORWARD_TO) {
    const secret = env.RESEND_WEBHOOK_SECRET ?? '';
    const apiKey = env.RESEND_API_KEY || (env.SMTP_HOST === 'smtp.resend.com' ? env.SMTP_PASS : '');
    const to = env.AUTHOR_FORWARD_TO?.trim() ?? '';
    if (!apiKey || !/^whsec_[A-Za-z0-9+/=]{24,}$/.test(secret) || !/^[^@,;<>\s]+@[^@,;<>\s]+\.[^@,;<>\s]+$/.test(to) ||
        to.toLowerCase().endsWith('@zombiezavod.lol')) throw new Error('Invalid Resend inbound mail configuration');
    inbound = { apiKey, secret, to };
  }

  const staticDir = env.STATIC_DIR ? path.resolve(env.STATIC_DIR) : production ? path.join(ROOT, 'dist') : null;

  return {
    region,
    production,
    port,
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
    defaultLang: preset.defaultLang,
    legal: {
      termsVersion: env.TERMS_VERSION || preset.legal.termsVersion,
      privacyVersion: env.PRIVACY_VERSION || preset.legal.privacyVersion,
      cookiesVersion: env.COOKIES_VERSION || preset.legal.cookiesVersion,
      pdVersion: preset.legal.pdVersion === null ? null : env.PD_VERSION || preset.legal.pdVersion,
    },
    requiredConsents: preset.requiredConsents,
    consentIpDays: int(env, 'CONSENT_IP_DAYS', preset.consentIpDays),
    databasePath: path.resolve(env.DATABASE_PATH || path.join(ROOT, 'server', 'data', `zombie-land-${region}.sqlite`)),
    origins,
    sessionDays: Math.max(1, int(env, 'SESSION_DAYS', 30)),
    // без ключа в разработке — случайный на время процесса: после перезапуска старые коды не подойдут
    secret: secret || randomBytes(32).toString('hex'),
    trustProxy: env.TRUST_PROXY === '1',
    staticDir,
    inbound,
    mail: {
      mode,
      from: env.MAIL_FROM || 'Zombie Land <no-reply@example.com>',
      outboxDir: path.resolve(env.OUTBOX_DIR || path.join(ROOT, 'server', '.outbox')),
      codeInSubject: codeInSubject === '1',
      smtp: {
        host: env.SMTP_HOST ?? '',
        port: int(env, 'SMTP_PORT', secure === 'starttls' ? 587 : 465),
        secure,
        user: env.SMTP_USER ?? '',
        pass: env.SMTP_PASS ?? '',
        caFile: env.SMTP_CA_FILE ? path.resolve(env.SMTP_CA_FILE) : '',
        timeoutMs: Math.max(100, int(env, 'SMTP_TIMEOUT_MS', 15_000)),
      },
    },
    limits: { ...LIMITS },
  };
}

function int(env: Env, name: string, fallback: number): number {
  const v = env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}
