import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../../server/config.ts';
import { openDb, SCHEMA_VERSION } from '../../server/db.ts';
import { Client, codeOf, CONSENT, DAY, login, ORIGIN, SEC, startServer } from './helpers.ts';

test('request validation and the error format', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  const err = async (method: string, url: string, body: unknown, status: number, code: string) => {
    const r = await c.req(method, url, body);
    assert.equal(r.status, status, `${method} ${url} ${JSON.stringify(body)?.slice(0, 60)}: ${r.text}`);
    assert.equal(r.json.error.code, code);
    assert.equal(typeof r.json.error.message, 'string');
    return r;
  };
  await err('POST', '/api/auth/request', 'x'.repeat(9000), 413, 'payload_too_large');
  await err('POST', '/api/auth/request', '{"email":', 400, 'invalid_json');
  await err('POST', '/api/auth/request', '[1,2]', 400, 'invalid_request');
  const unknown = await err(
    'POST',
    '/api/auth/request',
    { email: 'a@b.co', consent: CONSENT, admin: true },
    400,
    'invalid_request',
  );
  assert.equal(unknown.json.error.field, 'admin');
  for (const email of [
    '',
    'no-at',
    'a@b',
    'a b@c.de',
    'a@-x.com',
    `${'a'.repeat(65)}@b.co`,
    'a@b.co\r\nBcc: x@y.z',
    7,
  ]) {
    await err('POST', '/api/auth/request', { email, consent: CONSENT }, 400, 'invalid_email');
  }
  await err('POST', '/api/auth/request', { email: 'a@b.co', lang: 'de', consent: CONSENT }, 400, 'invalid_request');
  await err('POST', '/api/auth/verify', { email: 'a@b.co', code: '12ab56' }, 400, 'invalid_request');
  await err('POST', '/api/auth/verify', { email: 'a@b.co', code: 123456 }, 400, 'invalid_request');
  await err('POST', '/api/auth/verify', { email: 'nobody@b.co', code: '123456' }, 400, 'code_expired');
  await err('GET', '/api/nope', undefined, 404, 'not_found');
  const wrongMethod = await err('PUT', '/api/me', {}, 405, 'method_not_allowed');
  assert.equal(wrongMethod.headers.get('allow'), 'GET, PATCH, DELETE');
  await err('POST', '/api/scores', { mode: 'arena', score: 1, level: 1 }, 401, 'unauthorized');
  await err('GET', '/api/me/export', undefined, 401, 'unauthorized');
  await err('PATCH', '/api/me', { name: 'x' }, 401, 'unauthorized');
  await err('GET', '/api/scores', undefined, 400, 'invalid_mode');
  await err('GET', '/api/scores?mode=arena&limit=0', undefined, 400, 'invalid_request');
  await err('GET', '/api/scores?mode=arena&limit=101', undefined, 400, 'invalid_request');

  // кириллический домен приводится к punycode
  assert.equal((await c.req('POST', '/api/auth/request', { email: 'Igrok@Почта.РФ', consent: CONSENT })).status, 200);
  assert.equal(srv.takeMail()[0].to, 'igrok@xn--80a1acny.xn--p1ai');
});

test('score values are checked', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await login(srv, c, 'scores@example.com');
  const bad = [
    [{ mode: 'boss', score: 1, level: 1 }, 'invalid_mode'],
    [{ mode: 'arena', score: -1, level: 1 }, 'invalid_score'],
    [{ mode: 'arena', score: 1.5, level: 1 }, 'invalid_score'],
    [{ mode: 'arena', score: '100', level: 1 }, 'invalid_score'],
    [{ mode: 'arena', score: Number.MAX_SAFE_INTEGER + 1, level: 100 }, 'invalid_score'],
    [{ mode: 'arena', score: 1e12, level: 1 }, 'invalid_score'],
    [{ mode: 'arena', score: 1, level: 10_001 }, 'invalid_score'],
    [{ mode: 'arena', score: 1 }, 'invalid_score'],
    [{ mode: 'arena', score: 1, level: 1, meta: [] }, 'invalid_score'],
    [{ mode: 'arena', score: 1, level: 1, meta: { nested: { x: 1 } } }, 'invalid_score'],
    [{ mode: 'arena', score: 1, level: 1, meta: { city: 'x'.repeat(33) } }, 'invalid_score'],
    [{ mode: 'arena', score: 1, level: 1, meta: { city: '<script>' } }, 'invalid_score'],
    [{ mode: 'arena', score: 1, level: 1, meta: { 'bad key': 1 } }, 'invalid_score'],
    [
      { mode: 'arena', score: 1, level: 1, meta: Object.fromEntries([...'abcdefghi'].map((k) => [k, 1])) },
      'invalid_score',
    ],
    [{ mode: 'arena', score: 1, level: 1, cheat: true }, 'invalid_request'],
  ] as const;
  for (const [body, code] of bad) {
    const r = await c.req('POST', '/api/scores', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.error.code, code, JSON.stringify(body));
  }
  // история: только последние 20 на режим, лучший остаётся
  for (let i = 0; i < 25; i++) {
    const r = await c.req('POST', '/api/scores', { mode: 'arena', score: i === 3 ? 5000 : i, level: 1 });
    assert.equal(r.status, 200, r.text);
    srv.advance(10 * SEC);
  }
  assert.equal(srv.db.get<{ n: number }>('SELECT count(*) AS n FROM score_history')?.n, 20);
  assert.equal((await c.req('GET', '/api/scores?mode=arena')).json.scores[0].score, 5000);
});

test('security headers on API responses (development)', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const r = await new Client(srv.base).req('GET', '/api/config');
  assert.equal(r.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('strict-transport-security'), null, 'no HSTS on localhost');
  assert.equal(r.headers.get('access-control-allow-origin'), null, 'no CORS: site and API share one origin');
  // в разработке статику отдаёт Vite
  assert.equal((await new Client(srv.base).req('GET', '/')).status, 404);
});

test('development prints the code to the console but never the address', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await c.req('POST', '/api/auth/request', { email: 'console@example.com', consent: CONSENT });
  const code = codeOf(srv.takeMail()[0]);
  await c.req('POST', '/api/auth/verify', { email: 'console@example.com', code });
  const logs = srv.logs.join('\n');
  assert.ok(logs.includes(`код входа ${code}`));
  assert.ok(!logs.includes('console@example.com'));
  assert.ok(!logs.includes('127.0.0.1'), 'no IPs in logs');
});

test('production: Secure cookie, HSTS, no codes in logs, static build on the same origin', async (t) => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-dist-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>game</title>');
  fs.writeFileSync(path.join(dist, 'rules.html'), '<!doctype html><title>rules</title>');
  fs.writeFileSync(path.join(dist, 'assets', 'main-abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dist, '.env'), 'SECRET=1');
  const srv = await startServer({
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    TEST_OUTBOX: '1',
    MAIL_MODE: 'outbox',
    SECRET_KEY: 'x'.repeat(64),
    STATIC_DIR: dist,
  });
  t.after(async () => {
    await srv.close();
    fs.rmSync(dist, { recursive: true, force: true });
  });
  const c = new Client(srv.base);

  const page = await c.req('GET', '/');
  assert.equal(page.status, 200);
  assert.equal(page.text, '<!doctype html><title>game</title>');
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.equal(page.headers.get('strict-transport-security'), 'max-age=31536000');
  const csp = page.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.doesNotMatch(csp, /upgrade-insecure-requests/, 'the build must open locally over http');
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal((await c.req('GET', '/rules')).text, '<!doctype html><title>rules</title>');
  const asset = await c.req('GET', '/assets/main-abc123.js');
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8');
  for (const p of ['/.env', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc%2fpasswd', '/nope', '/%00']) {
    const r = await c.req('GET', p);
    assert.equal(r.status, 404, p);
    assert.ok(!r.text.includes('SECRET'), p);
  }
  assert.equal((await c.req('POST', '/', {})).status, 405);

  const v = await login(srv, c, 'prod@example.com');
  assert.match(v.setCookies[0], /; Secure$/);
  assert.ok(!srv.logs.some((l) => /код входа/.test(l)), 'production never prints codes');
});

test('maintenance forgets old codes, expired sessions and consent IPs after the retention period', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await login(srv, c, 'old@example.com');
  await c.req('POST', '/api/auth/request', { email: 'other@example.com', consent: CONSENT }); // так и не введённый код
  const count = (sql: string) => srv.db.get<{ n: number }>(sql)?.n;
  assert.equal(count('SELECT count(*) AS n FROM consents WHERE ip IS NOT NULL'), 2);

  srv.advance(11 * 60 * SEC);
  srv.maintenance();
  assert.equal(count('SELECT count(*) AS n FROM auth_codes WHERE code_hash IS NOT NULL OR ip IS NOT NULL'), 0);
  assert.equal(count('SELECT count(*) AS n FROM auth_codes'), 2, 'kept for a day for the rate limits');

  srv.advance(DAY);
  srv.maintenance();
  assert.equal(count('SELECT count(*) AS n FROM auth_codes'), 0);
  assert.equal(count('SELECT count(*) AS n FROM consents WHERE ip IS NOT NULL'), 2, 'IP still within 30 days');

  srv.advance(30 * DAY);
  srv.maintenance();
  assert.equal(count('SELECT count(*) AS n FROM consents WHERE ip IS NOT NULL'), 0);
  assert.equal(count('SELECT count(*) AS n FROM consents'), 2, 'the consent records themselves stay');
  assert.equal(count('SELECT count(*) AS n FROM sessions'), 0);
});

test('config: production requires a secret and an origin; bad values fail at start', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production', PUBLIC_ORIGIN: ORIGIN }), /SECRET_KEY/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', SECRET_KEY: 'x'.repeat(32) }), /PUBLIC_ORIGIN/);
  assert.throws(() => loadConfig({ SECRET_KEY: 'short' }), /at least 32/);
  assert.throws(() => loadConfig({ REGION: 'eu' }), /REGION/);
  assert.throws(() => loadConfig({ MAIL_MODE: 'pigeon' }), /MAIL_MODE/);
  assert.throws(() => loadConfig({ PUBLIC_ORIGIN: 'game.test/path' }), /PUBLIC_ORIGIN/);
  assert.throws(() => loadConfig({ PORT: '-1' }), /PORT/);
  const dev = loadConfig({});
  assert.equal(dev.region, 'intl');
  assert.equal(dev.port, 8787);
  assert.equal(dev.mail.mode, 'outbox');
  assert.equal(dev.staticDir, null);
  assert.ok(dev.origins.includes('http://localhost:5173'));
  const base = { NODE_ENV: 'production', SECRET_KEY: 'x'.repeat(32), PUBLIC_ORIGIN: 'https://a.example/' };
  assert.throws(() => loadConfig(base), /MAIL_MODE/);
  assert.throws(() => loadConfig({ ...base, HOST: '127.0.0.1', MAIL_MODE: 'outbox' }), /MAIL_MODE/);
  assert.throws(() => loadConfig({ ...base, MAIL_MODE: 'outbox', TEST_OUTBOX: '1' }), /MAIL_MODE/);
  assert.throws(() => loadConfig({ ...base, MAIL_MODE: 'smtp' }), /SMTP_HOST/);
  const smtp = { ...base, MAIL_MODE: 'smtp', SMTP_HOST: 'mail.example' };
  assert.throws(() => loadConfig(smtp), /MAIL_FROM/);
  const prod = loadConfig({ ...smtp, MAIL_FROM: 'login@a.example' });
  assert.deepEqual(prod.origins, ['https://a.example']);
  assert.match(prod.staticDir ?? '', /dist$/);
});

test('migrations run once and the schema version is stored', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-db-'));
  try {
    const file = path.join(dir, 'm.sqlite');
    const db1 = openDb(file);
    db1.run("INSERT INTO users VALUES ('u', 'e@x.co', 'n', 'en', 1, 1)");
    db1.close();
    const db2 = openDb(file);
    assert.equal(db2.get<{ user_version: number }>('PRAGMA user_version')?.user_version, SCHEMA_VERSION);
    assert.equal(db2.get<{ n: number }>('SELECT count(*) AS n FROM users')?.n, 1, 'data survives a restart');
    db2.raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    db2.close();
    assert.throws(() => openDb(file), /newer than this server/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tied scores use the same ordering for the public and personal ranks', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const clients = [new Client(srv.base), new Client(srv.base)];
  for (const [i, client] of clients.entries()) {
    await login(srv, client, `rank${i}@example.com`);
    const r = await client.req('POST', '/api/scores', { mode: 'arena', score: 1_624_401_685, level: 19 });
    assert.equal(r.status, 200);
  }
  for (const client of clients) {
    const { json } = await client.req('GET', '/api/scores?mode=arena');
    assert.equal(json.me.rank, json.scores.find((r: { me?: boolean }) => r.me).rank);
    const top = await client.req('GET', '/api/scores?mode=arena&limit=1');
    assert.equal(top.json.me.rank, json.me.rank);
  }
});
