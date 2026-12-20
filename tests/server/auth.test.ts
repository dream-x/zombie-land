import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, codeOf, CONSENT, DAY, login, MIN, SEC, startServer } from './helpers.ts';

test('mail limits per address: 1 per 60 s, 5 per hour', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  const ask = () => c.req('POST', '/api/auth/request', { email: 'limit@example.com', consent: CONSENT });

  assert.equal((await ask()).status, 200);
  const again = await ask();
  assert.equal(again.status, 429);
  assert.equal(again.json.error.code, 'rate_limited');
  assert.equal(again.json.error.retryAfter, 60);
  srv.advance(30 * SEC);
  assert.equal((await ask()).json.error.retryAfter, 30);

  for (let i = 2; i <= 5; i++) {
    srv.advance(60 * SEC);
    assert.equal((await ask()).status, 200, `request #${i}`);
  }
  srv.advance(60 * SEC);
  const hour = await ask();
  assert.equal(hour.status, 429, 'sixth request within an hour');
  // первый запрос был 5 мин 30 с назад — окно освободится через 54 мин 30 с
  assert.equal(hour.json.error.retryAfter, 3600 - 330);
  srv.advance(hour.json.error.retryAfter * SEC);
  assert.equal((await ask()).status, 200, 'the window moved on');
  assert.equal(srv.takeMail().length, 6);
});

test('mail limit per IP: 20 per hour', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  for (let i = 0; i < 20; i++) {
    const r = await c.req('POST', '/api/auth/request', { email: `p${i}@example.com`, consent: CONSENT });
    assert.equal(r.status, 200, `address #${i}`);
  }
  const blocked = await c.req('POST', '/api/auth/request', { email: 'p20@example.com', consent: CONSENT });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.json.error.retryAfter, 3600);
  srv.advance(3600 * SEC);
  assert.equal((await c.req('POST', '/api/auth/request', { email: 'p20@example.com', consent: CONSENT })).status, 200);
});

test('the same answer for new and known addresses', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await login(srv, c, 'known@example.com');
  srv.advance(MIN);
  const known = await c.req('POST', '/api/auth/request', { email: 'known@example.com', consent: CONSENT });
  const fresh = await c.req('POST', '/api/auth/request', { email: 'fresh@example.com', consent: CONSENT });
  assert.equal(known.status, fresh.status);
  assert.equal(known.text, fresh.text);
});

test('consents: intl needs terms + privacy, ru also needs a separate pd consent', async (t) => {
  const intl = await startServer();
  const ru = await startServer({ REGION: 'ru' });
  t.after(() => Promise.all([intl.close(), ru.close()]));
  const ci = new Client(intl.base);
  const cr = new Client(ru.base);
  const ask = (c: Client, email: string, consent?: unknown) =>
    c.req('POST', '/api/auth/request', consent === undefined ? { email } : { email, consent });

  const none = await ask(ci, 'a@example.com');
  assert.equal(none.status, 400);
  assert.equal(none.json.error.code, 'consent_required');
  assert.deepEqual(none.json.error.missing, ['terms', 'privacy']);
  assert.deepEqual((await ask(ci, 'a@example.com', { terms: true })).json.error.missing, ['privacy']);
  assert.deepEqual((await ask(ci, 'a@example.com', { terms: true, privacy: false })).json.error.missing, ['privacy']);
  const stringy = await ask(ci, 'a@example.com', { terms: 'true', privacy: true });
  assert.equal(stringy.json.error.code, 'invalid_request', 'only real booleans count as consent');
  assert.equal((await ask(ci, 'a@example.com', { terms: true, privacy: true, extra: true })).status, 400);
  assert.equal(intl.takeMail().length, 0, 'no mail without consent');

  // intl: pd не нужен и не записывается; письмо по умолчанию на английском
  assert.equal((await ask(ci, 'a@example.com', { terms: true, privacy: true, pd: true })).status, 200);
  const enMail = intl.takeMail()[0];
  assert.match(enMail.subject, /is your Zombie Land sign-in code$/);
  await ci.req('POST', '/api/auth/verify', { email: 'a@example.com', code: codeOf(enMail) });
  const intlConsents = (await ci.req('GET', '/api/me/export')).json.consents;
  assert.deepEqual(
    intlConsents.map((c: { doc: string }) => c.doc),
    ['terms', 'privacy'],
  );

  // ru: без отдельного согласия на обработку ПДн — отказ
  const rcfg = (await cr.req('GET', '/api/config')).json;
  assert.equal(rcfg.region, 'ru');
  assert.equal(rcfg.defaultLang, 'ru');
  assert.deepEqual(rcfg.features.requiredConsents, ['terms', 'privacy', 'pd']);
  assert.equal(typeof rcfg.legal.pdVersion, 'string');
  const noPd = await ask(cr, 'b@example.com', { terms: true, privacy: true });
  assert.equal(noPd.status, 400);
  assert.deepEqual(noPd.json.error.missing, ['pd']);
  assert.equal((await ask(cr, 'b@example.com', { terms: true, privacy: true, pd: true })).status, 200);
  const ruMail = ru.takeMail()[0];
  assert.match(ruMail.subject, /код для входа/, 'ru region writes in Russian by default');
  const v = await cr.req('POST', '/api/auth/verify', { email: 'b@example.com', code: codeOf(ruMail) });
  // ник по умолчанию — из русского банка: «Прилагательное Должность», без адреса
  assert.match(v.json.user.name, /^[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+$/);
  assert.ok(!v.json.user.name.includes('b@'));
  const ruConsents = (await cr.req('GET', '/api/me/export')).json.consents;
  assert.deepEqual(
    ruConsents.map((c: { doc: string; version: string; region: string }) => [c.doc, c.version, c.region]),
    [
      ['terms', rcfg.legal.termsVersion, 'ru'],
      ['privacy', rcfg.legal.privacyVersion, 'ru'],
      ['pd', rcfg.legal.pdVersion, 'ru'],
    ],
  );
  assert.equal((await cr.req('GET', '/api/me')).json.region, 'ru');
});

test('new document versions ask for consent again; marketing can be withdrawn', async (t) => {
  const srv = await startServer({ TERMS_VERSION: 'v1' });
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await login(srv, c, 'docs@example.com', { consent: { terms: true, privacy: true, marketing: true } });
  // новая редакция условий: та же база, сервер перезапущен с другой версией
  srv.config.legal.termsVersion = 'v2';
  const me = (await c.req('GET', '/api/me')).json.user;
  assert.equal(me.needsConsent, true);
  const bad = await c.req('POST', '/api/me/consent', { terms: false });
  assert.equal(bad.status, 400, 'required consent is not withdrawn here');
  const ok = await c.req('POST', '/api/me/consent', { terms: true, marketing: false });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.user.needsConsent, false);
  assert.equal(ok.json.user.marketing, false);
  const log = (await c.req('GET', '/api/me/export')).json.consents.map(
    (x: { doc: string; version: string; granted: boolean }) => `${x.doc}:${x.version}:${x.granted}`,
  );
  assert.deepEqual(log, [
    'terms:v1:true',
    'privacy:2026-11-14:true',
    'marketing:2026-11-14:true',
    'terms:v2:true',
    'marketing:2026-11-14:false',
  ]);
});

test('expired code is refused', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await c.req('POST', '/api/auth/request', { email: 'late@example.com', consent: CONSENT });
  const code = codeOf(srv.takeMail()[0]);
  srv.advance(10 * MIN);
  const late = await c.req('POST', '/api/auth/verify', { email: 'late@example.com', code });
  assert.equal(late.status, 400);
  assert.equal(late.json.error.code, 'code_expired');
  assert.equal(c.cookies.size, 0);
});

test('a newer code replaces the previous one', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await c.req('POST', '/api/auth/request', { email: 'twice@example.com', consent: CONSENT });
  const first = codeOf(srv.takeMail()[0]);
  srv.advance(MIN);
  await c.req('POST', '/api/auth/request', { email: 'twice@example.com', consent: CONSENT });
  const second = codeOf(srv.takeMail()[0]);
  if (first !== second) {
    const old = await c.req('POST', '/api/auth/verify', { email: 'twice@example.com', code: first });
    assert.equal(old.json.error.code, 'code_invalid');
  }
  assert.equal((await c.req('POST', '/api/auth/verify', { email: 'twice@example.com', code: second })).status, 200);
});

test('session expires after 30 days without visits and slides while the player comes back', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const idle = new Client(srv.base);
  const regular = new Client(srv.base);
  await login(srv, idle, 'idle@example.com');
  srv.advance(MIN);
  await login(srv, regular, 'regular@example.com');

  srv.advance(16 * DAY);
  const renewed = await regular.req('GET', '/api/me');
  assert.equal(renewed.json.user.email, 'regular@example.com');
  assert.match(renewed.setCookies[0] ?? '', /^zl_session=.+Max-Age=2592000/, 'cookie renewed after half the term');

  srv.advance(15 * DAY); // 31 день с входа
  const gone = await idle.req('GET', '/api/me');
  assert.equal(gone.json.user, null);
  assert.match(gone.setCookies[0] ?? '', /^zl_session=; .*Max-Age=0/, 'stale cookie is cleared');
  assert.equal(idle.cookies.size, 0);
  assert.equal((await regular.req('GET', '/api/me')).json.user.email, 'regular@example.com', '15 days since renewal');

  srv.advance(31 * DAY);
  assert.equal((await regular.req('GET', '/api/me')).json.user, null);
  const out = await regular.req('POST', '/api/scores', { mode: 'arena', score: 1, level: 1 });
  assert.equal(out.status, 401);
  assert.equal(out.json.error.code, 'unauthorized');
});

test('logout deletes the session', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await login(srv, c, 'bye@example.com');
  const token = c.cookies.get('zl_session') ?? '';
  const r = await c.req('POST', '/api/auth/logout');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  assert.equal(c.cookies.size, 0);
  c.cookies.set('zl_session', token);
  assert.equal((await c.req('GET', '/api/me')).json.user, null);
  assert.equal(srv.db.get<{ n: number }>('SELECT count(*) AS n FROM sessions')?.n, 0);
});

test('CSRF: state-changing requests from another origin are rejected', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await login(srv, c, 'victim@example.com');
  const name = (await c.req('GET', '/api/me')).json.user.name;

  for (const origin of ['http://evil.test', null, 'null', `${'http://game.test'}.evil.test`]) {
    for (const [method, url, body] of [
      ['PATCH', '/api/me', { name: 'Hacked' }],
      ['DELETE', '/api/me', { email: 'victim@example.com' }],
      ['POST', '/api/auth/logout', undefined],
      ['POST', '/api/scores', { mode: 'arena', score: 999999, level: 1 }],
      ['POST', '/api/auth/request', { email: 'victim@example.com', consent: CONSENT }],
    ] as const) {
      const r = await c.req(method, url, body, { origin });
      assert.equal(r.status, 403, `${method} ${url} from ${origin}`);
      assert.equal(r.json.error.code, 'bad_origin');
    }
  }
  const me = (await c.req('GET', '/api/me')).json.user;
  assert.equal(me.name, name, 'nothing changed');
  assert.equal(srv.takeMail().length, 0);

  // «простой» запрос формы с разрешённого адреса тоже не проходит: тело только application/json
  const form = await c.req('PATCH', '/api/me', 'name=Hacked', { headers: { 'content-type': 'text/plain' } });
  assert.equal(form.status, 415);
  assert.equal(form.json.error.code, 'unsupported_media_type');
  // разработка: Vite на localhost:5173 разрешён
  assert.equal((await c.req('PATCH', '/api/me', { name: 'Vite' }, { origin: 'http://localhost:5173' })).status, 200);
});
