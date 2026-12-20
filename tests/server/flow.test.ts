import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { Client, codeOf, dumpDb, login, SEC, startServer } from './helpers.ts';

test('full journey: code → burn after 5 wrong → sign in → name → scores → top → export → delete', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const a = new Client(srv.base);
  const email = 'player@example.com';

  const cfg = await a.req('GET', '/api/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.region, 'intl');
  assert.equal(cfg.json.defaultLang, 'en');
  assert.deepEqual(cfg.json.features.requiredConsents, ['terms', 'privacy']);
  assert.equal(cfg.json.legal.pdVersion, null);

  assert.deepEqual((await a.req('GET', '/api/me')).json, { user: null, region: 'intl' });

  // запрос кода: адрес приводится к нижнему регистру, письмо — на языке lang
  const r1 = await a.req('POST', '/api/auth/request', {
    email: '  Player@Example.COM ',
    lang: 'ru',
    consent: { terms: true, privacy: true, marketing: true },
  });
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.json, { ok: true });
  const [mail1, ...extra] = srv.takeMail();
  assert.equal(extra.length, 0);
  assert.equal(mail1.to, email);
  assert.match(mail1.subject, /^\d{6} — код для входа в Zombie Land$/);
  assert.match(mail1.text, /Код действует 10 минут/);
  const code1 = codeOf(mail1);

  // 5 неверных попыток сжигают код — верный после этого уже не подходит
  const wrong = code1 === '000000' ? '111111' : '000000';
  for (let left = 4; left >= 0; left--) {
    const r = await a.req('POST', '/api/auth/verify', { email, code: wrong });
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'code_invalid');
    assert.equal(r.json.error.attemptsLeft, left);
  }
  const burned = await a.req('POST', '/api/auth/verify', { email, code: code1 });
  assert.equal(burned.status, 400);
  assert.equal(burned.json.error.code, 'code_expired');
  assert.equal(a.cookies.size, 0);

  // новый код (после паузы 60 с) и верный ввод — cookie сессии
  srv.advance(61 * SEC);
  assert.equal(
    (
      await a.req('POST', '/api/auth/request', {
        email,
        lang: 'ru',
        consent: { terms: true, privacy: true, marketing: true },
      })
    ).status,
    200,
  );
  const code2 = codeOf(srv.takeMail()[0]);
  const v = await a.req('POST', '/api/auth/verify', {
    email: 'PLAYER@example.com',
    code: `${code2.slice(0, 3)} ${code2.slice(3)}`,
  });
  assert.equal(v.status, 200, v.text);
  assert.equal(v.json.user.email, email);
  // ник по умолчанию — случайный из русского банка (lang: ru), в нём нет адреса
  assert.match(v.json.user.name, /^[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+$/);
  assert.ok([...v.json.user.name].length <= srv.config.limits.nameMax);
  assert.equal(v.json.user.marketing, true);
  assert.equal(v.json.user.needsConsent, false);
  assert.equal(v.setCookies.length, 1);
  assert.match(v.setCookies[0], /^zl_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
  const token = a.cookies.get('zl_session') ?? '';

  // код одноразовый
  assert.equal((await a.req('POST', '/api/auth/verify', { email, code: code2 })).json.error.code, 'code_expired');

  const me = await a.req('GET', '/api/me');
  assert.equal(me.json.region, 'intl');
  assert.equal(me.json.user.email, email);
  const userId: string = me.json.user.id;

  // имя
  const named = await a.req('PATCH', '/api/me', { name: '  Зомбобой  ' });
  assert.equal(named.status, 200, named.text);
  assert.equal(named.json.user.name, 'Зомбобой');
  for (const name of ['', '   ', 'x'.repeat(21), 'a‮b', 'a\u0000b', '<b>hi</b>', 42]) {
    const r = await a.req('PATCH', '/api/me', { name });
    assert.equal(r.status, 400, `name ${JSON.stringify(name)}`);
    assert.equal(r.json.error.code, 'invalid_name');
  }
  assert.equal((await a.req('PATCH', '/api/me', { name: 'Ёжик-12 🧟' })).json.user.name, 'Ёжик-12 🧟');
  assert.equal((await a.req('PATCH', '/api/me', { name: 'Зомбобой' })).status, 200);

  // рекорды: не чаще раза в 10 с, лучший сохраняется
  const s1 = await a.req('POST', '/api/scores', { mode: 'arena', score: 1500, level: 3, meta: { kills: 40 } });
  assert.equal(s1.status, 200, s1.text);
  assert.equal(s1.json.improved, true);
  assert.equal(s1.json.best.rank, 1);
  const tooSoon = await a.req('POST', '/api/scores', { mode: 'arena', score: 1600, level: 3 });
  assert.equal(tooSoon.status, 429);
  assert.equal(tooSoon.json.error.code, 'rate_limited');
  assert.equal(tooSoon.json.error.retryAfter, 10);
  assert.equal(tooSoon.headers.get('retry-after'), '10');
  srv.advance(11 * SEC);
  const s2 = await a.req('POST', '/api/scores', { mode: 'arena', score: 900, level: 2 });
  assert.equal(s2.json.improved, false);
  assert.equal(s2.json.best.score, 1500);
  srv.advance(11 * SEC);
  const s3 = await a.req('POST', '/api/scores', {
    mode: 'city',
    score: 700,
    level: 2,
    meta: { city: 'Тверь', kills: 12 },
  });
  assert.equal(s3.json.improved, true);

  // второй игрок обгоняет на арене
  const b = new Client(srv.base);
  srv.advance(61 * SEC);
  await login(srv, b, 'second@example.com');
  assert.equal((await b.req('POST', '/api/scores', { mode: 'arena', score: 2000, level: 4 })).status, 200);

  const secondName = (await b.req('GET', '/api/me')).json.user.name;
  const top = await new Client(srv.base).req('GET', '/api/scores?mode=arena');
  assert.equal(top.status, 200);
  assert.equal(top.json.mode, 'arena');
  assert.equal(top.json.me, null);
  assert.deepEqual(
    top.json.scores.map((r: { rank: number; name: string; score: number; level: number }) => [
      r.rank,
      r.name,
      r.score,
      r.level,
    ]),
    [
      [1, secondName, 2000, 4],
      [2, 'Зомбобой', 1500, 3],
    ],
  );
  // в общей таблице только ники: ни адресов, ни id
  assert.ok(!top.text.includes('@') && !top.text.includes('second'));
  assert.deepEqual(top.json.scores[1].meta, { kills: 40 });
  assert.ok(!top.text.includes('@'), 'no emails in the public top');
  assert.ok(!top.text.includes(userId), 'no user ids in the public top');

  const mine = await a.req('GET', '/api/scores?mode=arena&limit=5');
  assert.deepEqual(mine.json.me, { rank: 2, score: 1500, level: 3, at: mine.json.me.at });
  assert.equal(mine.json.scores[1].me, true);
  assert.equal((await a.req('GET', '/api/scores?mode=arena&limit=1')).json.scores.length, 1);
  assert.equal((await a.req('GET', '/api/scores?mode=city')).json.scores[0].meta.city, 'Тверь');

  // экспорт — всё о себе
  const ex = await a.req('GET', '/api/me/export');
  assert.equal(ex.status, 200);
  assert.match(ex.headers.get('content-disposition') ?? '', /attachment; filename="zombie-land-my-data.json"/);
  assert.equal(ex.json.user.email, email);
  assert.equal(ex.json.user.name, 'Зомбобой');
  assert.deepEqual(
    ex.json.consents.map((c: { doc: string; granted: boolean; ip: string }) => [c.doc, c.granted, c.ip]),
    [
      ['terms', true, '127.0.0.1'],
      ['privacy', true, '127.0.0.1'],
      ['marketing', true, '127.0.0.1'],
    ],
  );
  assert.equal(ex.json.scores.best.length, 2);
  assert.equal(ex.json.scores.history.length, 3);
  assert.deepEqual(
    ex.json.sessions.map((s: { current: boolean }) => s.current),
    [true],
  );
  assert.ok(!ex.text.includes(token), 'export does not leak the session token');

  // удаление: подтверждение адресом
  const mismatch = await a.req('DELETE', '/api/me', { email: 'second@example.com' });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.json.error.code, 'confirm_mismatch');
  const del = await a.req('DELETE', '/api/me', { email: 'Player@Example.com' });
  assert.equal(del.status, 200, del.text);
  assert.deepEqual(del.json, { ok: true });
  assert.equal(a.cookies.size, 0, 'cookie is cleared');

  // старая cookie больше ничего не открывает, следов в базе нет
  a.cookies.set('zl_session', token);
  assert.deepEqual((await a.req('GET', '/api/me')).json, { user: null, region: 'intl' });
  const after = await a.req('GET', '/api/scores?mode=arena');
  assert.deepEqual(
    after.json.scores.map((r: { score: number }) => r.score),
    [2000],
  );
  const dump = dumpDb(srv.db);
  assert.ok(!dump.includes(userId), 'no rows reference the deleted user');
  assert.ok(!dump.includes(email), 'the deleted email is gone');
  assert.equal(
    srv.db.get<{ n: number }>('SELECT count(*) AS n FROM auth_codes WHERE ip IS NOT NULL OR consent IS NOT NULL')?.n,
    0,
  );

  // в базе (и в её файлах) нет открытых кодов и токенов
  const files = fs
    .readdirSync(srv.dir)
    .filter((f) => f.startsWith('db.sqlite'))
    .map((f) => fs.readFileSync(`${srv.dir}/${f}`).toString('latin1'))
    .join('');
  for (const secret of [code1, code2, token]) {
    assert.ok(!dump.includes(secret), 'secret in table values');
    assert.ok(!files.includes(secret), 'secret in database files');
  }
});

test('codes and session tokens are stored only as hashes', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await c.req('POST', '/api/auth/request', { email: 'hash@example.com', consent: { terms: true, privacy: true } });
  const code = codeOf(srv.takeMail()[0]);
  // пока код жив, в базе только его HMAC
  const pending = dumpDb(srv.db);
  assert.ok(!pending.includes(code));
  assert.ok(!pending.includes('hash@example.com'), 'pending codes do not keep the address in clear');
  await c.req('POST', '/api/auth/verify', { email: 'hash@example.com', code });
  const token = c.cookies.get('zl_session') ?? '';
  assert.equal(token.length, 43);
  const dump = dumpDb(srv.db);
  assert.ok(!dump.includes(token));
  assert.ok(!dump.includes(code));
  const session = srv.db.get<{ token_hash: string }>('SELECT token_hash FROM sessions');
  assert.match(session?.token_hash ?? '', /^[A-Za-z0-9_-]{43}$/);
});
