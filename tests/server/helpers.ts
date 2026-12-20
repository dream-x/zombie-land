import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../server/app.ts';
import type { Config } from '../../server/config.ts';
import { loadConfig } from '../../server/config.ts';
import type { Db } from '../../server/db.ts';
import { openDb } from '../../server/db.ts';
import { createMailer } from '../../server/mail.ts';

export const ORIGIN = 'http://game.test';
export const T0 = Date.UTC(2026, 10, 14, 12, 0, 0);
export const SEC = 1000;
export const MIN = 60 * SEC;
export const DAY = 24 * 60 * MIN;

export interface OutMail {
  to: string;
  subject: string;
  text: string;
}

export interface TestServer {
  base: string;
  config: Config;
  db: Db;
  dir: string;
  logs: string[];
  now(): number;
  advance(ms: number): void;
  maintenance(): void;
  /** письма, появившиеся в outbox с прошлого вызова */
  takeMail(): OutMail[];
  close(): Promise<void>;
}

/** Настоящий сервер на 127.0.0.1 со случайным портом, временной базой, outbox и подменёнными часами */
export async function startServer(env: Record<string, string> = {}): Promise<TestServer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-server-'));
  const config = loadConfig({
    PUBLIC_ORIGIN: ORIGIN,
    DATABASE_PATH: path.join(dir, 'db.sqlite'),
    OUTBOX_DIR: path.join(dir, 'outbox'),
    ...env,
  });
  const db = openDb(config.databasePath);
  let t = T0;
  const logs: string[] = [];
  const log = (line: string) => logs.push(line);
  const app = createApp({ config, db, mailer: createMailer(config, log), now: () => t, log });
  const server = http.createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const seen = new Set<string>();
  return {
    base: `http://127.0.0.1:${port}`,
    config,
    db,
    dir,
    logs,
    now: () => t,
    advance: (ms) => {
      t += ms;
    },
    maintenance: () => app.maintenance(),
    takeMail() {
      const out = config.mail.outboxDir;
      if (!fs.existsSync(out)) return [];
      const fresh = fs.readdirSync(out).filter((f) => !seen.has(f));
      for (const f of fresh) seen.add(f);
      return fresh.map((f) => parseEml(fs.readFileSync(path.join(out, f), 'utf8')));
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Разбирает письмо, которое пишет server/mail.ts: заголовки, тема в RFC 2047, тело в base64 */
export function parseEml(raw: string): OutMail {
  const [head, ...rest] = raw.split('\r\n\r\n');
  const headers = new Map<string, string>();
  for (const line of head.replace(/\r\n /g, ' ').split('\r\n')) {
    const i = line.indexOf(':');
    headers.set(line.slice(0, i).toLowerCase(), line.slice(i + 1).trim());
  }
  const subject = (headers.get('subject') ?? '').replace(/=\?UTF-8\?B\?([^?]*)\?=\s*/g, (_, b64: string) =>
    Buffer.from(b64, 'base64').toString('utf8'),
  );
  const text = Buffer.from(rest.join('\r\n\r\n').replace(/\r\n/g, ''), 'base64').toString('utf8');
  return { to: headers.get('to') ?? '', subject, text };
}

export function codeOf(mail: OutMail): string {
  const m = /\b(\d{6})\b/.exec(mail.text);
  if (!m) throw new Error(`no code in mail: ${mail.text}`);
  return m[1];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- ответы API разбираются в каждом тесте по-своему
type Json = any;

export interface Res {
  status: number;
  headers: Headers;
  json: Json;
  text: string;
  setCookies: string[];
}

/** HTTP-клиент с банкой cookie, как браузер на сайте: по умолчанию шлёт Origin сайта */
export class Client {
  base: string;
  cookies = new Map<string, string>();

  constructor(base: string) {
    this.base = base;
  }

  async req(
    method: string,
    url: string,
    body?: unknown,
    opts: { origin?: string | null; headers?: Record<string, string> } = {},
  ): Promise<Res> {
    const headers: Record<string, string> = {};
    if (method !== 'GET' && opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
    if (body !== undefined) headers['content-type'] = 'application/json';
    Object.assign(headers, opts.headers);
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookie) headers.cookie = cookie;
    const res = await fetch(this.base + url, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const setCookies = res.headers.getSetCookie();
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i);
      if (/Max-Age=0\b/.test(sc)) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(i + 1));
    }
    const text = await res.text();
    let json: Json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, json, text, setCookies };
  }
}

export const CONSENT = { terms: true, privacy: true };

/** Полный вход: запрос кода → письмо → ввод кода */
export async function login(
  srv: TestServer,
  client: Client,
  email: string,
  body: Record<string, unknown> = {},
): Promise<Res> {
  const r = await client.req('POST', '/api/auth/request', { email, consent: CONSENT, ...body });
  if (r.status !== 200) throw new Error(`request failed: ${r.text}`);
  const mails = srv.takeMail();
  if (mails.length !== 1) throw new Error(`expected 1 mail, got ${mails.length}`);
  const v = await client.req('POST', '/api/auth/verify', { email, code: codeOf(mails[0]) });
  if (v.status !== 200) throw new Error(`verify failed: ${v.text}`);
  return v;
}

/** Все значения всех таблиц одной строкой — искать в ней то, чего в базе быть не должно */
export function dumpDb(db: Db): string {
  const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
  return tables.map(({ name }) => JSON.stringify(db.all(`SELECT * FROM "${name}"`))).join('\n');
}
