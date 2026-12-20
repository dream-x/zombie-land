import type { IncomingMessage, ServerResponse } from 'node:http';
import { deleteMe, exportMe, getMe, patchMe, postConsent } from './account.ts';
import type { UserRow } from './auth.ts';
import { DAY, logout, requestCode, verifyCode } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import {
  ApiError,
  checkOrigin,
  clientIp,
  createRateLimiter,
  ipBucket,
  rateLimited,
  readJson,
  securityHeaders,
  sendError,
  sendJson,
} from './http.ts';
import type { Mailer } from './mail.ts';
import { receiveMail } from './inbound.ts';
import { submitScore, topScores } from './scores.ts';
import { serveStatic } from './static.ts';
import { MODES } from './validate.ts';

export interface Deps {
  config: Config;
  db: Db;
  mailer: Mailer;
  /** часы подменяются в тестах */
  now: () => number;
  log: (line: string) => void;
}

/** Всё, что знает обработчик о запросе */
export interface Ctx extends Deps {
  req: IncomingMessage;
  url: URL;
  ip: string;
  /** время запроса, мс */
  t: number;
  body: Record<string, unknown>;
  /** Set-Cookie ответа */
  cookies: string[];
  headers: Record<string, string>;
  /** undefined — сессию ещё не искали, null — не вошёл */
  auth?: { user: UserRow; tokenHash: string } | null;
}

type Handler = (ctx: Ctx) => unknown;

/** GET /api/config — что сайту нужно знать о регионе до входа */
function getConfig({ config }: Ctx) {
  return {
    region: config.region,
    defaultLang: config.defaultLang,
    legal: config.legal,
    features: {
      scores: true,
      modes: MODES,
      requiredConsents: config.requiredConsents,
      marketingConsent: true,
      deleteConfirm: 'email',
      codeLength: 6,
      codeTtlSec: config.limits.codeTtlMs / 1000,
      nameMax: config.limits.nameMax,
    },
  };
}

const ROUTES: Record<string, Partial<Record<string, Handler>>> = {
  '/api/health': { GET: () => ({ ok: true }) },
  '/api/config': { GET: getConfig },
  '/api/auth/request': { POST: requestCode },
  '/api/auth/verify': { POST: verifyCode },
  '/api/auth/logout': { POST: logout },
  '/api/me': { GET: getMe, PATCH: patchMe, DELETE: deleteMe },
  '/api/me/consent': { POST: postConsent },
  '/api/me/export': { GET: exportMe },
  '/api/scores': { GET: topScores, POST: submitScore },
};

const SAFE = new Set(['GET', 'HEAD']);

export function createApp(input: Omit<Deps, 'now' | 'log'> & Partial<Pick<Deps, 'now' | 'log'>>) {
  const deps: Deps = { now: Date.now, log: (line) => console.log(line), ...input };
  const { config, db } = deps;
  // общий предел на /api с одного адреса: перебор, флуд таблицы рекордов и выгрузок; сверх него — лимиты маршрутов
  const perIp = createRateLimiter(60_000);

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    if (url.pathname !== '/api/health') {
      const ip = clientIp(req, config.trustProxy);
      const L = config.limits;
      const wait = perIp.hit(ipBucket(ip), deps.now(), L.apiPerIpMinute, L.apiRateKeys);
      if (wait !== null) throw rateLimited(wait);
    }
    // Только этот маршрут принимает серверные уведомления без браузерного Origin.
    if (url.pathname === '/api/mail/inbound' && config.inbound && req.method === 'POST') {
      await receiveMail(req, config.inbound, deps.now());
      sendJson(res, 200, { ok: true });
      return;
    }
    const route = ROUTES[url.pathname];
    if (!route) throw new ApiError(404, 'not_found', 'No such API endpoint');
    const method = req.method === 'HEAD' ? 'GET' : (req.method ?? 'GET');
    const handler = route[method];
    if (!handler) {
      const allow = Object.keys(route).join(', ');
      throw new ApiError(405, 'method_not_allowed', `Use ${allow}`, undefined, { Allow: allow });
    }
    const unsafe = !SAFE.has(method);
    if (unsafe) checkOrigin(req, config.origins);
    const ctx: Ctx = {
      ...deps,
      req,
      url,
      ip: clientIp(req, config.trustProxy),
      t: deps.now(),
      body: unsafe ? await readJson(req, config.limits.bodyBytes) : {},
      cookies: [],
      headers: {},
    };
    try {
      const result = await handler(ctx);
      sendJson(res, 200, result, { ...ctx.headers, ...(ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {}) });
    } catch (e) {
      // cookie (например, сброс просроченной сессии) уходит и с ошибкой
      if (e instanceof ApiError && ctx.cookies.length) sendError(res, e, { 'Set-Cookie': ctx.cookies });
      else throw e;
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = performance.now();
    let path = '?';
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      path = url.pathname;
      const isApi = path === '/api' || path.startsWith('/api/');
      for (const [k, v] of Object.entries(securityHeaders(config.production, isApi ? 'api' : 'page'))) {
        res.setHeader(k, v);
      }
      if (isApi) await api(req, res, url);
      else if (config.staticDir) await serveStatic(req, res, url, config.staticDir);
      else throw new ApiError(404, 'not_found', 'Not found (the API server does not serve pages in development)');
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
      } else if (e instanceof ApiError) {
        sendError(res, e);
      } else {
        // в сообщениях SQLite и Node нет адресов и кодов; тело запроса в лог не пишется
        deps.log(`[error] ${req.method} ${path}: ${(e as Error)?.stack ?? String(e)}`);
        sendError(res, new ApiError(500, 'internal', 'Internal server error'));
      }
    }
    // без IP, адресов и строки запроса
    deps.log(`${req.method} ${path} ${res.statusCode} ${Math.round(performance.now() - started)}ms`);
  }

  /** Уборка: старые коды и сессии, IP в журнале согласий старше срока. Раз в час и при старте */
  function maintenance(): void {
    const t = deps.now();
    db.tx(() => {
      db.run('DELETE FROM auth_codes WHERE created_at <= ?', t - DAY);
      db.run(
        'UPDATE auth_codes SET code_hash = NULL, consent = NULL, ip = NULL WHERE expires_at <= ? AND (code_hash IS NOT NULL OR ip IS NOT NULL)',
        t,
      );
      db.run('DELETE FROM sessions WHERE expires_at <= ?', t);
      db.run('UPDATE consents SET ip = NULL WHERE ip IS NOT NULL AND at <= ?', t - config.consentIpDays * DAY);
    });
  }

  return { handle, maintenance, deps, perIp };
}
