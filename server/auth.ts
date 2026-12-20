import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { randomNickname } from '../src/core/nickname.ts';
import type { Ctx } from './app.ts';
import type { Config, ConsentDoc, Lang } from './config.ts';
import { ApiError, badRequest, ipBucket, parseCookies, rateLimited, sessionCookie } from './http.ts';
import { loginMail } from './mail.ts';
import { onlyKeys, parseConsent, parseEmail, parseLang } from './validate.ts';

export const COOKIE = 'zl_session';
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export interface UserRow {
  id: string;
  email: string;
  name: string;
  lang: Lang;
  created_at: number;
  last_login_at: number;
}

interface CodeRow {
  id: number;
  code_hash: string | null;
  attempts: number;
  lang: Lang;
  consent: string | null;
  ip: string | null;
  expires_at: number;
}

interface PendingConsent {
  docs: { doc: ConsentDoc; version: string }[];
}

/** Токен сессии в базе — SHA-256: у 32 случайных байт перебирать нечего, ключ не нужен */
export const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');

/** Код (10⁶ вариантов), адрес и IP — HMAC с секретом сервера: без ключа утёкшая база их не выдаст */
export const keyed = (secret: string, kind: string, value: string) =>
  createHmac('sha256', secret).update(`${kind}\0${value}`).digest('base64url');

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function versionOf(config: Config, doc: ConsentDoc): string {
  switch (doc) {
    case 'terms':
      return config.legal.termsVersion;
    case 'pd':
      return config.legal.pdVersion ?? config.legal.privacyVersion;
    case 'cookies':
      return config.legal.cookiesVersion;
    default:
      // согласие на рассылку описано в политике конфиденциальности — версия та же
      return config.legal.privacyVersion;
  }
}

// ---------- POST /api/auth/request ----------

export async function requestCode(ctx: Ctx) {
  const { config, db, t } = ctx;
  const L = config.limits;
  onlyKeys(ctx.body, ['email', 'lang', 'consent']);
  const email = parseEmail(ctx.body.email);
  const lang = parseLang(ctx.body.lang, config.defaultLang);
  const consent = parseConsent(ctx.body.consent, config);

  const emailHash = keyed(config.secret, 'email', email);
  // IPv6 — по подсети /64: у одного абонента их 2^64 адресов, по одному адресу лимит обходится
  const ipHash = keyed(config.secret, 'ip', ipBucket(ctx.ip));
  checkMailLimits(ctx, emailHash, ipHash);

  const docs = (['terms', 'privacy', 'pd', 'marketing'] as const)
    .filter((d) => consent[d])
    .map((doc) => ({ doc, version: versionOf(config, doc) }));
  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const id = db.run(
    `INSERT INTO auth_codes (email_hash, ip_hash, code_hash, lang, consent, ip, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    emailHash,
    ipHash,
    keyed(config.secret, 'code', `${email}\0${code}`),
    lang,
    JSON.stringify({ docs } satisfies PendingConsent),
    ctx.ip,
    t,
    t + L.codeTtlMs,
  ).lastInsertRowid;

  const mail = loginMail(lang, email, code, L.codeTtlMs, config.origins[0] ?? '', config.mail.codeInSubject);
  try {
    await ctx.mailer.send(mail, { code });
  } catch (e) {
    // Письмо не ушло: новый код не действует, но попытка остаётся в лимитах — каждая стоила обращения
    // к почтовому серверу (отказы портят репутацию отправителя). Прежний код, если письмо с ним
    // уже пришло, остаётся в силе.
    db.run('UPDATE auth_codes SET code_hash = NULL, consent = NULL, ip = NULL WHERE id = ?', id);
    ctx.log(`[mail] send failed: ${(e as Error).message}`);
    throw new ApiError(503, 'mail_unavailable', 'Could not send the email, try again later');
  }
  // действует только последний отправленный код на адрес
  db.run(
    'UPDATE auth_codes SET code_hash = NULL, consent = NULL, ip = NULL WHERE email_hash = ? AND id < ? AND code_hash IS NOT NULL',
    emailHash,
    id,
  );
  // один ответ и для нового, и для существующего адреса
  return { ok: true };
}

/** Лимиты на письма: адрес — 1 в 60 с, 5 в час, 10 в сутки; IP — 20 в час; весь сервер — 200 в час */
function checkMailLimits(ctx: Ctx, emailHash: string, ipHash: string): void {
  const { db, t } = ctx;
  const L = ctx.config.limits;
  const total = db.get<{ n: number; first: number | null }>(
    'SELECT count(*) AS n, min(created_at) AS first FROM auth_codes WHERE created_at > ?',
    t - HOUR,
  );
  if (total && total.first !== null && total.n >= L.mailPerHourTotal) {
    ctx.log(`[mail] server-wide limit: ${total.n} codes in the last hour`);
    throw rateLimited(total.first + HOUR - t);
  }
  const byIp = db.all<{ created_at: number }>(
    'SELECT created_at FROM auth_codes WHERE ip_hash = ? AND created_at > ? ORDER BY created_at',
    ipHash,
    t - HOUR,
  );
  if (byIp.length >= L.mailPerIpHour) throw rateLimited(byIp[byIp.length - L.mailPerIpHour].created_at + HOUR - t);

  const byAddr = db.all<{ created_at: number }>(
    'SELECT created_at FROM auth_codes WHERE email_hash = ? AND created_at > ? ORDER BY created_at',
    emailHash,
    t - DAY,
  );
  const last = byAddr.at(-1);
  if (last && t - last.created_at < L.mailGapMs) throw rateLimited(last.created_at + L.mailGapMs - t);
  const hour = byAddr.filter((r) => r.created_at > t - HOUR);
  if (hour.length >= L.mailPerAddressHour) {
    throw rateLimited(hour[hour.length - L.mailPerAddressHour].created_at + HOUR - t);
  }
  if (byAddr.length >= L.mailPerAddressDay) {
    throw rateLimited(byAddr[byAddr.length - L.mailPerAddressDay].created_at + DAY - t);
  }
}

// ---------- POST /api/auth/verify ----------

export function verifyCode(ctx: Ctx) {
  const { config, db, t } = ctx;
  onlyKeys(ctx.body, ['email', 'code']);
  const email = parseEmail(ctx.body.email);
  const code = typeof ctx.body.code === 'string' ? ctx.body.code.replace(/[\s-]/g, '') : '';
  if (!/^\d{6}$/.test(code)) throw badRequest('Code must be 6 digits', 'code');

  // последний действующий код: неотправленный (сбой почты) не перекрывает прежний, уже пришедший
  const row = db.get<CodeRow>(
    `SELECT id, code_hash, attempts, lang, consent, ip, expires_at FROM auth_codes
     WHERE email_hash = ? AND code_hash IS NOT NULL ORDER BY id DESC LIMIT 1`,
    keyed(config.secret, 'email', email),
  );
  if (!row || row.code_hash === null || row.expires_at <= t) {
    throw new ApiError(400, 'code_expired', 'The code has expired or was not requested, request a new one');
  }
  if (!sameHash(row.code_hash, keyed(config.secret, 'code', `${email}\0${code}`))) {
    const attempts = row.attempts + 1;
    const left = Math.max(0, config.limits.codeMaxAttempts - attempts);
    if (left === 0) {
      db.run(
        'UPDATE auth_codes SET attempts = ?, code_hash = NULL, consent = NULL, ip = NULL WHERE id = ?',
        attempts,
        row.id,
      );
    } else {
      db.run('UPDATE auth_codes SET attempts = ? WHERE id = ?', attempts, row.id);
    }
    throw new ApiError(400, 'code_invalid', 'Wrong code', { attemptsLeft: left });
  }

  const user = db.tx(() => {
    db.run('UPDATE auth_codes SET code_hash = NULL, consent = NULL, ip = NULL WHERE id = ?', row.id);
    let u = db.get<UserRow>('SELECT * FROM users WHERE email = ?', email);
    if (u) {
      db.run('UPDATE users SET last_login_at = ? WHERE id = ?', t, u.id);
    } else {
      u = {
        id: randomUUID(),
        email,
        name: defaultName(row.lang, config.limits.nameMax),
        lang: row.lang,
        created_at: t,
        last_login_at: t,
      };
      db.run(
        'INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)',
        u.id,
        u.email,
        u.name,
        u.lang,
        u.created_at,
        u.last_login_at,
      );
    }
    const pending = JSON.parse(row.consent ?? '{"docs":[]}') as PendingConsent;
    recordConsents(
      ctx,
      u.id,
      pending.docs.map((d) => ({ ...d, granted: true })),
      row.ip,
    );
    startSession(ctx, u.id);
    return u;
  });
  return { user: publicUser(ctx, user) };
}

/** «Ржавый Прораб» / «Sleepy Janitor» — случайный ник на языке игрока, пока он не сменит имя; адрес в имя не попадает */
export function defaultName(lang: Lang, max: number): string {
  return randomNickname(lang, (n) => randomInt(n), max);
}

// ---------- сессии ----------

function startSession(ctx: Ctx, userId: string): void {
  const { config, db, t } = ctx;
  const token = randomBytes(32).toString('base64url');
  const ttl = config.sessionDays * DAY;
  db.run(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    sha256(token),
    userId,
    t,
    t + ttl,
  );
  // не больше N устройств: самые старые сессии выходят
  db.run(
    `DELETE FROM sessions WHERE user_id = ? AND rowid NOT IN
       (SELECT rowid FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT ?)`,
    userId,
    userId,
    config.limits.sessionsPerUser,
  );
  ctx.cookies.push(sessionCookie(COOKIE, token, ttl / 1000, config.production));
}

export function clearSessionCookie(ctx: Ctx): void {
  ctx.cookies.push(sessionCookie(COOKIE, '', 0, ctx.config.production));
}

/**
 * Пользователь по cookie или null. Сессия скользящая: если до конца осталось меньше половины срока,
 * срок продлевается и cookie выставляется заново — играющий хотя бы раз в 15 дней не выходит из аккаунта.
 */
export function currentUser(ctx: Ctx): UserRow | null {
  if (ctx.auth !== undefined) return ctx.auth?.user ?? null;
  ctx.auth = null;
  const token = parseCookies(ctx.req.headers.cookie).get(COOKIE);
  if (!token) return null;
  const { config, db, t } = ctx;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    clearSessionCookie(ctx);
    return null;
  }
  const hash = sha256(token);
  const row = db.get<UserRow & { expires_at: number }>(
    'SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?',
    hash,
  );
  if (!row || row.expires_at <= t) {
    if (row) db.run('DELETE FROM sessions WHERE token_hash = ?', hash);
    clearSessionCookie(ctx);
    return null;
  }
  const ttl = config.sessionDays * DAY;
  if (row.expires_at - t < ttl / 2) {
    db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', t + ttl, hash);
    ctx.cookies.push(sessionCookie(COOKIE, token, ttl / 1000, config.production));
  }
  const user: UserRow = {
    id: row.id,
    email: row.email,
    name: row.name,
    lang: row.lang,
    created_at: row.created_at,
    last_login_at: row.last_login_at,
  };
  ctx.auth = { user, tokenHash: hash };
  return user;
}

export function requireUser(ctx: Ctx): UserRow {
  const user = currentUser(ctx);
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first');
  return user;
}

// ---------- POST /api/auth/logout ----------

export function logout(ctx: Ctx) {
  const token = parseCookies(ctx.req.headers.cookie).get(COOKIE);
  if (token) ctx.db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
  clearSessionCookie(ctx);
  return { ok: true };
}

// ---------- журнал согласий ----------

interface ConsentState {
  doc: ConsentDoc;
  version: string;
  granted: number;
}

export function consentState(ctx: Ctx, userId: string): Map<ConsentDoc, ConsentState> {
  const rows = ctx.db.all<ConsentState>(
    `SELECT doc, version, granted FROM consents
     WHERE id IN (SELECT max(id) FROM consents WHERE user_id = ? GROUP BY doc)`,
    userId,
  );
  return new Map(rows.map((r) => [r.doc, r]));
}

/** Пишет в журнал только изменения: новая версия документа, выдача или отзыв */
export function recordConsents(
  ctx: Ctx,
  userId: string,
  entries: { doc: ConsentDoc; version: string; granted: boolean }[],
  ip: string | null,
): void {
  const state = consentState(ctx, userId);
  for (const e of entries) {
    const prev = state.get(e.doc);
    if (prev && prev.version === e.version && prev.granted === Number(e.granted)) continue;
    ctx.db.run(
      'INSERT INTO consents (user_id, doc, version, granted, region, at, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      userId,
      e.doc,
      e.version,
      Number(e.granted),
      ctx.config.region,
      ctx.t,
      ip,
    );
  }
}

export function publicUser(ctx: Ctx, u: UserRow) {
  const state = consentState(ctx, u.id);
  const needsConsent = ctx.config.requiredConsents.some((doc) => {
    const s = state.get(doc);
    return !s || s.granted !== 1 || s.version !== versionOf(ctx.config, doc);
  });
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    lang: u.lang,
    createdAt: new Date(u.created_at).toISOString(),
    marketing: state.get('marketing')?.granted === 1,
    needsConsent,
  };
}
