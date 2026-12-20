import type { Ctx } from './app.ts';
import {
  clearSessionCookie,
  currentUser,
  DAY,
  keyed,
  publicUser,
  recordConsents,
  requireUser,
  versionOf,
} from './auth.ts';
import type { ConsentDoc } from './config.ts';
import { ApiError, badRequest, rateLimited } from './http.ts';
import { onlyKeys, parseEmail, parseName } from './validate.ts';

const iso = (ms: number) => new Date(ms).toISOString();

/** GET /api/me */
export function getMe(ctx: Ctx) {
  const user = currentUser(ctx);
  return { user: user ? publicUser(ctx, user) : null, region: ctx.config.region };
}

/** PATCH /api/me { name } */
export function patchMe(ctx: Ctx) {
  const user = requireUser(ctx);
  onlyKeys(ctx.body, ['name']);
  if (ctx.body.name === undefined) throw badRequest('Nothing to change', 'name');
  const name = parseName(ctx.body.name, ctx.config.limits.nameMax);
  ctx.db.run('UPDATE users SET name = ? WHERE id = ?', name, user.id);
  return { user: publicUser(ctx, { ...user, name }) };
}

/**
 * POST /api/me/consent { terms?, privacy?, pd?, marketing?, cookies? } — принять новые редакции документов
 * (когда в /api/me needsConsent = true), включить или отозвать рассылку, записать выбор в баннере cookie
 * (true — «Согласен», false — «Только необходимые»; версия — действующая редакция политики cookie).
 * Обязательные согласия здесь не отзываются: их отзыв — это удаление аккаунта (DELETE /api/me).
 * Журнал пишет только изменения и не больше consentPerUserDay записей в сутки на игрока.
 */
export function postConsent(ctx: Ctx) {
  const user = requireUser(ctx);
  const { config } = ctx;
  onlyKeys(ctx.body, ['terms', 'privacy', 'pd', 'marketing', 'cookies']);
  const entries: { doc: ConsentDoc; version: string; granted: boolean }[] = [];
  for (const doc of ['terms', 'privacy', 'pd'] as const) {
    const v = ctx.body[doc];
    if (v === undefined || (doc === 'pd' && config.region !== 'ru')) continue;
    if (v !== true) {
      throw badRequest(`consent ${doc} can only be accepted; delete the account to withdraw it`, doc);
    }
    entries.push({ doc, version: versionOf(config, doc), granted: true });
  }
  for (const doc of ['marketing', 'cookies'] as const) {
    const v = ctx.body[doc];
    if (v === undefined) continue;
    if (typeof v !== 'boolean') throw badRequest(`${doc} must be a boolean`, doc);
    entries.push({ doc, version: versionOf(config, doc), granted: v });
  }
  if (entries.length === 0) throw badRequest('Nothing to change');
  const recent = ctx.db.get<{ n: number; first: number | null }>(
    'SELECT count(*) AS n, min(at) AS first FROM consents WHERE user_id = ? AND at > ?',
    user.id,
    ctx.t - DAY,
  );
  if (recent && recent.first !== null && recent.n >= config.limits.consentPerUserDay) {
    throw rateLimited(recent.first + DAY - ctx.t, 'Too many consent changes today, try again tomorrow');
  }
  recordConsents(ctx, user.id, entries, ctx.ip);
  return { user: publicUser(ctx, user) };
}

/** GET /api/me/export — всё, что сервер хранит об игроке, одним JSON-файлом */
export function exportMe(ctx: Ctx) {
  const user = requireUser(ctx);
  const { db } = ctx;
  const sessions = db.all<{ token_hash: string; created_at: number; expires_at: number }>(
    'SELECT token_hash, created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at',
    user.id,
  );
  const consents = db.all<{
    doc: string;
    version: string;
    granted: number;
    region: string;
    at: number;
    ip: string | null;
  }>('SELECT doc, version, granted, region, at, ip FROM consents WHERE user_id = ? ORDER BY id', user.id);
  type ScoreRow = { mode: string; score: number; level: number; meta: string | null; at: number };
  const score = (r: ScoreRow) => ({
    mode: r.mode,
    score: r.score,
    level: r.level,
    meta: parseMeta(r.meta),
    at: iso(r.at),
  });
  const best = db.all<ScoreRow>(
    'SELECT mode, score, level, meta, at FROM best_scores WHERE user_id = ? ORDER BY mode',
    user.id,
  );
  const history = db.all<ScoreRow>(
    'SELECT mode, score, level, meta, at FROM score_history WHERE user_id = ? ORDER BY id',
    user.id,
  );
  ctx.headers['Content-Disposition'] = 'attachment; filename="zombie-land-my-data.json"';
  return {
    service: 'Zombie Land',
    region: ctx.config.region,
    exportedAt: iso(ctx.t),
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      lang: user.lang,
      createdAt: iso(user.created_at),
      lastLoginAt: iso(user.last_login_at),
    },
    sessions: sessions.map((s) => ({
      createdAt: iso(s.created_at),
      expiresAt: iso(s.expires_at),
      current: s.token_hash === ctx.auth?.tokenHash,
    })),
    consents: consents.map((c) => ({
      doc: c.doc,
      version: c.version,
      granted: c.granted === 1,
      region: c.region,
      at: iso(c.at),
      ip: c.ip,
    })),
    scores: { best: best.map(score), history: history.map(score) },
  };
}

/**
 * DELETE /api/me { email } — удаляет аккаунт, сессии, рекорды, согласия и следы кодов входа.
 * Подтверждение — адрес аккаунта, введённый заново: защищает от случайного нажатия и не зависит от почты
 * (право на удаление работает, даже если письма не доходят). Подделать запрос с чужого сайта мешает проверка Origin.
 */
export function deleteMe(ctx: Ctx) {
  const user = requireUser(ctx);
  onlyKeys(ctx.body, ['email']);
  const mismatch = () =>
    new ApiError(400, 'confirm_mismatch', 'Type your account email to confirm', { field: 'email' });
  let email: string;
  try {
    email = parseEmail(ctx.body.email);
  } catch {
    throw mismatch();
  }
  if (email !== user.email) throw mismatch();
  ctx.db.tx(() => {
    ctx.db.run('DELETE FROM users WHERE id = ?', user.id); // сессии, согласия и рекорды — каскадом
    ctx.db.run('DELETE FROM auth_codes WHERE email_hash = ?', keyed(ctx.config.secret, 'email', email));
  });
  ctx.auth = null;
  clearSessionCookie(ctx);
  return { ok: true };
}

export function parseMeta(meta: string | null): Record<string, unknown> | null {
  return meta === null ? null : (JSON.parse(meta) as Record<string, unknown>);
}
