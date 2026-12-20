// Мок API для разработки (VITE_MOCK_API=1 — middleware в vite.config.ts) и тестов (mockFetch).
// Повторяет контракт сервера: пути, тела, коды ошибок с полями (missing, retryAfter, attemptsLeft, max)
// и cookie zl_session. Всё в памяти процесса. Код из «письма» — всегда MOCK_CODE; сервер разработки печатает его.
import { MAX_LEVEL, scoreLimit } from '../../src/core/scoreLimits';
import { looksLikeEmail, NAME_MAX, randomNickname } from '../../src/core/nickname';
import { DOC_VERSIONS, requiredConsents, type Region } from '../region';

export const MOCK_CODE = '123456';
const CODE_TTL_SEC = 600;
const RESEND_GAP_SEC = 60;
const MAX_ATTEMPTS = 5;
const SESSION_COOKIE = 'zl_session';

export interface MockRequest {
  method: string;
  /** путь без /api и без query: /auth/request, /me, /scores */
  path: string;
  query: URLSearchParams;
  body: unknown;
  cookies: Record<string, string>;
}
export interface MockResponse {
  status: number;
  json: unknown;
  setCookie?: string;
}

interface MockUser {
  id: string;
  email: string;
  name: string;
  lang: string;
  createdAt: number;
  marketing: boolean;
  consents: { doc: string; version: string; granted: boolean; at: number }[];
}
interface MockScore {
  userId: string;
  mode: 'arena' | 'city';
  score: number;
  level: number;
  meta: Record<string, unknown> | null;
  at: number;
}

const fail = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): MockResponse => ({
  status,
  json: { error: { code, message, ...extra } },
});
const ok = (json: unknown, setCookie?: string): MockResponse => ({ status: 200, json, setCookie });
const isEmail = (s: unknown): s is string => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;

/** Таблица не пустая с первого запуска: вымышленные игроки, только в моке */
const DEMO: [string, 'arena' | 'city', number, number, Record<string, unknown> | null][] = [
  ['Прораб', 'arena', 48200, 7, null],
  ['Вахтёр', 'arena', 31760, 6, null],
  ['night_shift', 'arena', 22400, 5, null],
  ['Кладовщица', 'arena', 15120, 5, null],
  ['crowbar_kid', 'arena', 9600, 4, null],
  ['Сантехник', 'arena', 4800, 3, null],
  ['Прораб', 'city', 61800, 6, { cleared: 5, city: 'Дальнее Сутулищево' }],
  ['night_shift', 'city', 40350, 5, { cleared: 4, city: 'Lower Munchton' }],
  ['Вахтёр', 'city', 22900, 4, { cleared: 3, city: 'Мычалинка-3' }],
  ['crowbar_kid', 'city', 8700, 2, { cleared: 1, city: 'West Shuffleworth' }],
];

/** Лишние поля тела → 400 invalid_request, как у сервера */
const extraKeys = (body: Record<string, unknown>, allowed: string[]): string[] => Object.keys(body).filter((k) => !allowed.includes(k));

export function createMockApi(opts: { region?: Region; now?: () => number; seedDemo?: boolean; log?: (s: string) => void } = {}) {
  const region: Region = opts.region ?? 'intl';
  const now = opts.now ?? (() => Date.now());
  const users = new Map<string, MockUser>(); // по email
  const codes = new Map<string, { code: string; at: number; attempts: number; consent: Record<string, unknown>; lang: string }>();
  const sessions = new Map<string, string>(); // токен → email
  const scores: MockScore[] = [];
  let seq = 1;

  if (opts.seedDemo !== false) {
    const byName = new Map<string, MockUser>();
    for (const [name, mode, score, level, meta] of DEMO) {
      let u = byName.get(name);
      if (!u) {
        u = { id: `demo-${seq}`, email: `demo${seq++}@example.invalid`, name, lang: 'ru', createdAt: 0, marketing: false, consents: [] };
        byName.set(name, u);
        users.set(u.email, u);
      }
      scores.push({ userId: u.id, mode, score, level, meta, at: Date.UTC(2026, 10, 1) + seq * 3_600_000 });
    }
  }

  const v = DOC_VERSIONS[region];
  const legal = {
    termsVersion: v.terms?.version ?? '',
    privacyVersion: v.privacy?.version ?? '',
    cookiesVersion: v.cookies?.version ?? '',
    pdVersion: v.consent?.version ?? null,
  };
  const docVersion: Record<string, string> = { terms: legal.termsVersion, privacy: legal.privacyVersion, pd: legal.pdVersion ?? '' };
  const userBySession = (cookies: Record<string, string>): MockUser | null => {
    const email = sessions.get(cookies[SESSION_COOKIE] ?? '');
    return email ? (users.get(email) ?? null) : null;
  };
  const accepted = (u: MockUser, doc: string): boolean => {
    const last = [...u.consents].reverse().find((c) => c.doc === doc);
    return !!last && last.granted && last.version === docVersion[doc];
  };
  const pub = (u: MockUser) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    lang: u.lang,
    createdAt: new Date(u.createdAt).toISOString(),
    marketing: u.marketing,
    needsConsent: requiredConsents(region).some((d) => !accepted(u, d)),
  });
  const clearCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  const record = (u: MockUser, consent: Record<string, unknown>) => {
    for (const doc of ['terms', 'privacy', 'pd'])
      if (consent[doc] === true) u.consents.push({ doc, version: docVersion[doc], granted: true, at: now() });
    if (typeof consent.marketing === 'boolean') {
      u.marketing = consent.marketing;
      u.consents.push({ doc: 'marketing', version: '', granted: consent.marketing, at: now() });
    }
    // выбор в баннере cookie: true — «Согласен», false — «Только необходимые»
    if (typeof consent.cookies === 'boolean') u.consents.push({ doc: 'cookies', version: legal.cookiesVersion, granted: consent.cookies, at: now() });
  };

  function best(mode: 'arena' | 'city'): MockScore[] {
    const top = new Map<string, MockScore>();
    for (const s of scores) {
      if (s.mode !== mode) continue;
      const b = top.get(s.userId);
      if (!b || s.score > b.score) top.set(s.userId, s);
    }
    return [...top.values()].sort((a, b) => b.score - a.score || a.at - b.at);
  }

  function handle(req: MockRequest): MockResponse {
    const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
    const me = userBySession(req.cookies);
    const route = `${req.method.toUpperCase()} ${req.path}`;
    const allowed: Record<string, string[]> = {
      'POST /auth/request': ['email', 'lang', 'consent'],
      'POST /auth/verify': ['email', 'code'],
      'POST /auth/logout': [],
      'PATCH /me': ['name'],
      'POST /me/consent': ['terms', 'privacy', 'pd', 'marketing', 'cookies'],
      'DELETE /me': ['email'],
      'POST /scores': ['mode', 'score', 'level', 'meta'],
    };
    if (allowed[route]) {
      const extra = extraKeys(body, allowed[route]);
      if (extra.length) return fail(400, 'invalid_request', `Unknown fields: ${extra.join(', ')}`);
    }
    switch (route) {
      case 'GET /config':
        return ok({
          region,
          defaultLang: region === 'ru' ? 'ru' : 'en',
          legal,
          features: {
            scores: true,
            modes: ['arena', 'city'],
            requiredConsents: requiredConsents(region),
            marketingConsent: true,
            deleteConfirm: 'email',
            codeLength: MOCK_CODE.length,
            codeTtlSec: CODE_TTL_SEC,
            nameMax: NAME_MAX,
          },
        });

      case 'POST /auth/request': {
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!isEmail(email)) return fail(400, 'invalid_email', 'Email address is not valid');
        const consent = (typeof body.consent === 'object' && body.consent !== null ? body.consent : {}) as Record<string, unknown>;
        const missing = requiredConsents(region).filter((k) => consent[k] !== true);
        if (missing.length) return fail(400, 'consent_required', 'Required consent missing', { missing });
        const prev = codes.get(email);
        const wait = prev ? RESEND_GAP_SEC - Math.floor((now() - prev.at) / 1000) : 0;
        if (wait > 0) return fail(429, 'rate_limited', 'Too many requests', { retryAfter: wait });
        codes.set(email, { code: MOCK_CODE, at: now(), attempts: 0, consent, lang: body.lang === 'ru' ? 'ru' : 'en' });
        opts.log?.(`[mock api] code for ${email}: ${MOCK_CODE}`);
        return ok({ ok: true });
      }

      case 'POST /auth/verify': {
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const entry = codes.get(email);
        if (!entry || now() - entry.at > CODE_TTL_SEC * 1000 || entry.attempts >= MAX_ATTEMPTS)
          return fail(400, 'code_expired', 'Code expired, request a new one');
        if (body.code !== entry.code) {
          entry.attempts++;
          return fail(400, 'code_invalid', 'Wrong code', { attemptsLeft: MAX_ATTEMPTS - entry.attempts });
        }
        codes.delete(email);
        let u = users.get(email);
        if (!u) {
          // как сервер: случайный ник на языке игрока, адрес почты в имя не попадает
          const name = randomNickname(entry.lang === 'ru' ? 'ru' : 'en');
          u = { id: `u-${seq++}`, email, name, lang: entry.lang, createdAt: now(), marketing: false, consents: [] };
          users.set(email, u);
        }
        record(u, entry.consent);
        const token = `mock-${seq++}-${Math.floor(now() % 1e9)}`;
        sessions.set(token, email);
        return ok({ user: pub(u) }, `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
      }

      case 'POST /auth/logout':
        sessions.delete(req.cookies[SESSION_COOKIE] ?? '');
        return ok({ ok: true }, clearCookie);

      case 'GET /me':
        return ok({ user: me ? pub(me) : null, region });

      case 'PATCH /me': {
        if (!me) return fail(401, 'unauthorized', 'Sign in first');
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (name.length < 1 || [...name].length > NAME_MAX) return fail(400, 'invalid_name', 'Bad name', { max: NAME_MAX });
        if (looksLikeEmail(name)) return fail(400, 'name_is_email', 'Name must not be an email address', { field: 'name' });
        me.name = name;
        return ok({ user: pub(me) });
      }

      case 'POST /me/consent': {
        if (!me) return fail(401, 'unauthorized', 'Sign in first');
        record(me, body);
        return ok({ user: pub(me) });
      }

      case 'GET /me/export': {
        if (!me) return fail(401, 'unauthorized', 'Sign in first');
        return ok({
          exportedAt: new Date(now()).toISOString(),
          user: pub(me),
          consents: me.consents.map((c) => ({ ...c, at: new Date(c.at).toISOString() })),
          scores: scores
            .filter((s) => s.userId === me.id)
            .map((s) => ({ mode: s.mode, score: s.score, level: s.level, meta: s.meta, at: new Date(s.at).toISOString() })),
        });
      }

      case 'DELETE /me': {
        if (!me) return fail(401, 'unauthorized', 'Sign in first');
        if (typeof body.email !== 'string' || body.email.trim().toLowerCase() !== me.email)
          return fail(400, 'confirm_mismatch', 'Email does not match the account');
        users.delete(me.email);
        for (const [t, e] of sessions) if (e === me.email) sessions.delete(t);
        for (let i = scores.length - 1; i >= 0; i--) if (scores[i].userId === me.id) scores.splice(i, 1);
        return ok({ ok: true }, clearCookie);
      }

      case 'GET /scores': {
        const mode = req.query.get('mode');
        if (mode !== 'arena' && mode !== 'city') return fail(400, 'invalid_mode', 'mode must be arena or city');
        const limit = Math.min(100, Math.max(1, Number(req.query.get('limit')) || 20));
        const all = best(mode);
        const names = new Map([...users.values()].map((u) => [u.id, u.name]));
        const rows = all.slice(0, limit).map((s, i) => ({
          rank: i + 1,
          name: names.get(s.userId) ?? '',
          score: s.score,
          level: s.level,
          meta: s.meta,
          at: new Date(s.at).toISOString(),
          me: me?.id === s.userId,
        }));
        const mine = me ? all.findIndex((s) => s.userId === me.id) : -1;
        const m = mine >= 0 ? all[mine] : null;
        return ok({ mode, scores: rows, me: m ? { rank: mine + 1, score: m.score, level: m.level, at: new Date(m.at).toISOString() } : null });
      }

      case 'POST /scores': {
        if (!me) return fail(401, 'unauthorized', 'Sign in first');
        const { mode, score, level } = body;
        if (mode !== 'arena' && mode !== 'city') return fail(400, 'invalid_mode', 'mode must be arena or city');
        if (typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > MAX_LEVEL)
          return fail(400, 'invalid_score', 'level out of range');
        if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > scoreLimit(mode, level))
          return fail(400, 'invalid_score', 'score out of range');
        const meta = typeof body.meta === 'object' && body.meta !== null ? (body.meta as Record<string, unknown>) : null;
        if (meta && (Object.keys(meta).length > 8 || Object.values(meta).some((x) => typeof x === 'object' || (typeof x === 'string' && x.length > 32))))
          return fail(400, 'invalid_score', 'meta must be flat, ≤ 8 keys, strings ≤ 32');
        const last = scores.filter((s) => s.userId === me.id).at(-1);
        if (last && now() - last.at < 10_000) return fail(429, 'rate_limited', 'Too many scores', { retryAfter: 10 });
        const prev = best(mode).find((s) => s.userId === me.id);
        scores.push({ userId: me.id, mode, score, level, meta, at: now() });
        const improved = !prev || (score as number) > prev.score;
        return ok({ ok: true, improved, best: improved ? score : prev?.score });
      }
    }
    return fail(404, 'not_found', `No route ${route}`);
  }

  return { handle, region, users, scores };
}
export type MockApi = ReturnType<typeof createMockApi>;

/** fetch поверх мока с банкой cookie — для тестов клиента без сервера и без браузера */
export function mockFetch(api: MockApi): (input: string, init?: RequestInit) => Promise<Response> {
  const jar: Record<string, string> = {};
  return async (input, init) => {
    const url = new URL(input, 'http://mock.local');
    const raw = typeof init?.body === 'string' ? init.body : '';
    const res = api.handle({
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/api/, ''),
      query: url.searchParams,
      body: raw ? JSON.parse(raw) : null,
      cookies: { ...jar },
    });
    if (res.setCookie) {
      const [pair, ...attrs] = res.setCookie.split(';');
      const [k, val] = pair.split('=');
      if (attrs.some((a) => a.trim() === 'Max-Age=0')) delete jar[k.trim()];
      else jar[k.trim()] = val;
    }
    return new Response(JSON.stringify(res.json), { status: res.status, headers: { 'Content-Type': 'application/json' } });
  };
}
