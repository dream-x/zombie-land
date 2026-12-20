import { scoreLimit } from '../src/core/scoreLimits.ts';
import { parseMeta as metaOf } from './account.ts';
import type { Ctx } from './app.ts';
import { currentUser, requireUser } from './auth.ts';
import { badRequest, rateLimited } from './http.ts';
import type { Mode } from './validate.ts';
import { onlyKeys, parseInt0, parseMeta, parseMode } from './validate.ts';

interface BestRow {
  user_id: string;
  name: string;
  score: number;
  level: number;
  meta: string | null;
  at: number;
}

/** GET /api/scores?mode=arena|city&limit=20 — лучшие результаты игроков; только имена, без адресов и id */
export function topScores(ctx: Ctx) {
  const L = ctx.config.limits;
  const mode = parseMode(ctx.url.searchParams.get('mode'));
  const rawLimit = ctx.url.searchParams.get('limit');
  let limit = L.topDefault;
  if (rawLimit !== null) {
    limit = Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > L.topMax) {
      throw badRequest(`limit must be an integer from 1 to ${L.topMax}`, 'limit');
    }
  }
  const me = currentUser(ctx);
  const rows = ctx.db.all<BestRow>(
    `SELECT b.user_id, u.name, b.score, b.level, b.meta, b.at
     FROM best_scores b JOIN users u ON u.id = b.user_id
     WHERE b.mode = ? ORDER BY b.score DESC, b.at ASC, b.user_id LIMIT ?`,
    mode,
    limit,
  );
  return {
    mode,
    scores: rows.map((r, i) => ({
      rank: i + 1,
      name: r.name,
      score: r.score,
      level: r.level,
      meta: metaOf(r.meta),
      at: new Date(r.at).toISOString(),
      ...(me && r.user_id === me.id ? { me: true } : {}),
    })),
    me: me ? myBest(ctx, me.id, mode) : null,
  };
}

function myBest(ctx: Ctx, userId: string, mode: Mode) {
  const mine = ctx.db.get<BestRow>('SELECT * FROM best_scores WHERE user_id = ? AND mode = ?', userId, mode);
  if (!mine) return null;
  const ahead = ctx.db.get<{ n: number }>(
    `SELECT count(*) AS n FROM best_scores WHERE mode = ?
     AND (score > ? OR (score = ? AND (at, user_id) < (?, ?)))`,
    mode,
    mine.score,
    mine.score,
    mine.at,
    userId,
  );
  return { rank: (ahead?.n ?? 0) + 1, score: mine.score, level: mine.level, at: new Date(mine.at).toISOString() };
}

/**
 * POST /api/scores { mode, score, level, meta? } — только вошедшим, не чаще раза в 10 секунд.
 * Хранится лучший результат на режим и последние N результатов. Значения присылает клиент:
 * сервер проверяет пределы и частоту, но не может доказать, что забег был честным.
 */
export function submitScore(ctx: Ctx) {
  const user = requireUser(ctx);
  const { db, t } = ctx;
  const L = ctx.config.limits;
  onlyKeys(ctx.body, ['mode', 'score', 'level', 'meta']);
  const mode = parseMode(ctx.body.mode);
  const level = parseInt0(ctx.body.level, 'level', L.levelMax);
  const score = parseInt0(ctx.body.score, 'score', scoreLimit(mode, level));
  const meta = parseMeta(ctx.body.meta, L.metaBytes);

  const last = db.get<{ at: number | null }>('SELECT max(at) AS at FROM score_history WHERE user_id = ?', user.id)?.at;
  if (last != null && t - last < L.scoreGapMs) {
    throw rateLimited(last + L.scoreGapMs - t, 'Scores can be sent once per 10 seconds');
  }

  const improved = db.tx(() => {
    db.run(
      'INSERT INTO score_history (user_id, mode, score, level, meta, at) VALUES (?, ?, ?, ?, ?, ?)',
      user.id,
      mode,
      score,
      level,
      meta,
      t,
    );
    db.run(
      `DELETE FROM score_history WHERE user_id = ? AND mode = ? AND id NOT IN
         (SELECT id FROM score_history WHERE user_id = ? AND mode = ? ORDER BY id DESC LIMIT ?)`,
      user.id,
      mode,
      user.id,
      mode,
      L.scoreHistory,
    );
    const best = db.get<{ score: number }>(
      'SELECT score FROM best_scores WHERE user_id = ? AND mode = ?',
      user.id,
      mode,
    );
    if (best && best.score >= score) return false;
    db.run(
      `INSERT INTO best_scores (user_id, mode, score, level, meta, at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, mode) DO UPDATE SET score = excluded.score, level = excluded.level,
         meta = excluded.meta, at = excluded.at`,
      user.id,
      mode,
      score,
      level,
      meta,
      t,
    );
    return true;
  });
  return { ok: true, improved, best: myBest(ctx, user.id, mode) };
}
