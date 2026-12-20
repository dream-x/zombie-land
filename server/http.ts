import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIPv6 } from 'node:net';

/** Ошибка API. Ответ всегда `{ error: { code, message, ...extra } }`; code стабилен — по нему клиент переводит текст */
export class ApiError extends Error {
  status: number;
  code: string;
  extra: Record<string, unknown> | undefined;
  headers: Record<string, string> | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    extra?: Record<string, unknown>,
    headers?: Record<string, string>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
    this.headers = headers;
  }
}

export const badRequest = (message: string, field?: string) =>
  new ApiError(400, 'invalid_request', message, field ? { field } : undefined);

export function rateLimited(retryAfterMs: number, message = 'Too many requests, try again later'): ApiError {
  const retryAfter = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return new ApiError(429, 'rate_limited', message, { retryAfter }, { 'Retry-After': String(retryAfter) });
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string | string[]> = {},
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

export function sendError(res: ServerResponse, e: ApiError, headers: Record<string, string | string[]> = {}): void {
  sendJson(res, e.status, { error: { code: e.code, message: e.message, ...e.extra } }, { ...headers, ...e.headers });
}

export async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > limit) throw tooLarge(limit);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw tooLarge(limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

/** Тело запроса как JSON-объект. Пустое тело — {}. Ограничение размера, только application/json */
export async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  const type = String(req.headers['content-type'] ?? '');
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    throw new ApiError(415, 'unsupported_media_type', 'Request body must be application/json');
  }
  let value: unknown;
  try {
    value = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new ApiError(400, 'invalid_json', 'Request body is not valid JSON');
  }
  if (!isPlainObject(value)) throw badRequest('Request body must be a JSON object');
  return value;
}

function tooLarge(limit: number) {
  return new ApiError(413, 'payload_too_large', `Request body is larger than ${limit} bytes`, undefined, {
    Connection: 'close',
  });
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const name = part.slice(0, i).trim();
    if (!out.has(name)) out.set(name, part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookie(name: string, value: string, maxAgeSec: number, secure: boolean): string {
  return [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/**
 * Защита от CSRF для изменяющих запросов (вместе с SameSite=Lax и обязательным application/json):
 * Origin должен быть из списка разрешённых. Браузеры шлют Origin на любой POST/PATCH/DELETE;
 * без него запрос отклоняется (curl: добавьте -H "Origin: http://localhost:8787").
 */
export function checkOrigin(req: IncomingMessage, origins: string[]): void {
  const origin = req.headers.origin;
  if (!origin || !origins.includes(origin)) {
    throw new ApiError(403, 'bad_origin', 'Cross-site request rejected');
  }
}

/** IP клиента. TRUST_PROXY=1 — сервер стоит за одним обратным прокси, берём адрес, который дописал он */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = String(req.headers['x-forwarded-for'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (fwd.length > 0) return fwd[fwd.length - 1];
  }
  return (req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
}

/**
 * Ключ для лимитов по адресу: IPv4 как есть, IPv6 — подсеть /64 (абоненту обычно выдают целую /64,
 * и перебором адресов внутри неё обходится любой лимит «на IP»).
 */
export function ipBucket(ip: string): string {
  if (!isIPv6(ip)) return ip;
  const addr = ip.split('%')[0];
  const [head, tail] = addr.includes('::') ? addr.split('::') : [addr, null];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  // IPv4 в хвосте (::ffff:1.2.3.4, 64:ff9b::1.2.3.4) занимает две группы
  const v4 = (right.at(-1) ?? left.at(-1) ?? '').includes('.') ? 1 : 0;
  const groups =
    tail === null
      ? left
      : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length - v4)).fill('0'), ...right];
  const prefix = groups.slice(0, 4).map((g) => parseInt(g, 16));
  return prefix.length === 4 && prefix.every((n) => Number.isInteger(n))
    ? `${prefix.map((n) => n.toString(16)).join(':')}::/64`
    : ip;
}

/**
 * Простое ограничение частоты в памяти процесса: не больше limit запросов за окно windowMs на ключ.
 * Окно фиксированное (на стыке окон возможен двойной всплеск — для защиты от перебора и флуда этого хватает).
 * Ключей не больше maxKeys: при переполнении забываются истёкшие окна, а если и это не помогло — все.
 */
export function createRateLimiter(windowMs: number) {
  const hits = new Map<string, { start: number; n: number }>();
  return {
    /** null — можно; иначе — через сколько мс снова можно */
    hit(key: string, t: number, limit: number, maxKeys: number): number | null {
      let h = hits.get(key);
      if (!h || t - h.start >= windowMs) {
        if (!h && hits.size >= maxKeys) {
          for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
          if (hits.size >= maxKeys) hits.clear();
        }
        h = { start: t, n: 0 };
        hits.set(key, h);
      }
      h.n++;
      return h.n > limit ? h.start + windowMs - t : null;
    },
    get size() {
      return hits.size;
    },
  };
}

/**
 * CSP для страниц: игра рисует в canvas/WebGL, звук через WebAudio (загрузка — fetch с того же origin),
 * шрифты свои (@fontsource), без inline-скриптов и eval. Phaser ставит стили элементам из JS,
 * поэтому style-src разрешает inline. data:/blob: — картинки и звук, которые движок собирает в памяти.
 */
const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];

export function securityHeaders(production: boolean, kind: 'api' | 'page'): Record<string, string> {
  // upgrade-insecure-requests не ставим: все адреса относительные, а сборку в production-режиме
  // должно быть можно открыть локально по http://127.0.0.1 — от https защищает HSTS
  const csp = kind === 'api' ? ["default-src 'none'", "frame-ancestors 'none'"] : PAGE_CSP;
  return {
    'Content-Security-Policy': csp.join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    // HSTS только в продакшене: на localhost он бы навсегда переключил браузер на https
    ...(production ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
}
