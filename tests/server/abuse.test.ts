// Злоупотребление с клиента: частота запросов с одного адреса, общий предел писем, рост журнала согласий,
// ник по умолчанию без адреса почты.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRateLimiter, ipBucket } from '../../server/http.ts';
import { NAME_MAX, NICK_BANKS, randomNickname } from '../../src/core/nickname.ts';
import { Client, CONSENT, DAY, login, MIN, SEC, startServer } from './helpers.ts';

test('ipBucket: IPv4 as is, IPv6 by /64 subnet', () => {
  assert.equal(ipBucket('203.0.113.7'), '203.0.113.7');
  assert.equal(ipBucket('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(ipBucket('2001:db8:1:2::9'), '2001:db8:1:2::/64');
  assert.equal(ipBucket('2001:0db8:0001:0002:ffff::1'), '2001:db8:1:2::/64');
  assert.notEqual(ipBucket('2001:db8:1:3::1'), ipBucket('2001:db8:1:2::1'));
  assert.equal(ipBucket('::1'), '0:0:0:0::/64');
  assert.equal(ipBucket('fe80::1%en0'), 'fe80:0:0:0::/64');
  assert.equal(ipBucket('unknown'), 'unknown');
});

test('rate limiter forgets old windows when it is full', () => {
  const rl = createRateLimiter(60_000);
  assert.equal(rl.hit('a', 0, 2, 3), null);
  assert.equal(rl.hit('a', 1, 2, 3), null);
  assert.equal(rl.hit('a', 2, 2, 3), 59_998);
  rl.hit('b', 0, 2, 3);
  rl.hit('c', 0, 2, 3);
  // четвёртый ключ при полной таблице: истёкшие окна забыты, память не растёт
  rl.hit('d', 70_000, 2, 3);
  assert.equal(rl.size, 1);
  assert.equal(rl.hit('a', 70_001, 2, 3), null);
});

test('every /api route shares one per-IP limit; /api/health is not counted; IPv6 counts by /64', async (t) => {
  const srv = await startServer({ TRUST_PROXY: '1' });
  t.after(() => srv.close());
  srv.config.limits.apiPerIpMinute = 5;
  const c = new Client(srv.base);
  const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } });

  for (let i = 0; i < 5; i++)
    assert.equal((await c.req('GET', '/api/scores?mode=arena', undefined, from('198.51.100.1'))).status, 200);
  const blocked = await c.req('GET', '/api/config', undefined, from('198.51.100.1'));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.json.error.code, 'rate_limited');
  assert.equal(blocked.headers.get('retry-after'), '60');
  // и изменяющие запросы, и несуществующие пути
  assert.equal(
    (await c.req('POST', '/api/auth/verify', { email: 'x@example.com', code: '000000' }, from('198.51.100.1'))).status,
    429,
  );
  assert.equal((await c.req('GET', '/api/nope', undefined, from('198.51.100.1'))).status, 429);
  assert.equal((await c.req('GET', '/api/health', undefined, from('198.51.100.1'))).status, 200);
  // другой адрес — свой счёт
  assert.equal((await c.req('GET', '/api/config', undefined, from('198.51.100.2'))).status, 200);
  // новая минута — снова можно
  srv.advance(MIN);
  assert.equal((await c.req('GET', '/api/config', undefined, from('198.51.100.1'))).status, 200);

  // IPv6: адреса одной /64 — один счёт
  for (let i = 1; i <= 5; i++) {
    assert.equal((await c.req('GET', '/api/config', undefined, from(`2001:db8:aa:bb::${i}`))).status, 200);
  }
  assert.equal((await c.req('GET', '/api/config', undefined, from('2001:db8:aa:bb:ffff::77'))).status, 429);
  assert.equal((await c.req('GET', '/api/config', undefined, from('2001:db8:aa:bc::1'))).status, 200);
});

test('server-wide mail cap per hour: many addresses from many IPs cannot burn the mail provider', async (t) => {
  const srv = await startServer({ TRUST_PROXY: '1' });
  t.after(() => srv.close());
  srv.config.limits.mailPerHourTotal = 3;
  const c = new Client(srv.base);
  const ask = (i: number) =>
    c.req(
      'POST',
      '/api/auth/request',
      { email: `bot${i}@example.com`, consent: CONSENT },
      { headers: { 'x-forwarded-for': `192.0.2.${i}` } },
    );
  for (let i = 1; i <= 3; i++) assert.equal((await ask(i)).status, 200, `mail #${i}`);
  const blocked = await ask(4);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.json.error.retryAfter, 3600);
  assert.equal(srv.takeMail().length, 3);
  assert.ok(srv.logs.some((l) => l.includes('server-wide limit')));
  srv.advance(3600 * SEC + 1);
  assert.equal((await ask(5)).status, 200);
});

test('cookie choice goes to the consent journal; the journal cannot be flooded', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  const c = new Client(srv.base);
  await login(srv, c, 'cookie@example.com'); // terms + privacy — две записи
  const cookiesVersion = srv.config.legal.cookiesVersion;

  assert.equal((await c.req('POST', '/api/me/consent', { cookies: true })).status, 200);
  assert.equal((await c.req('POST', '/api/me/consent', { cookies: true })).status, 200); // не изменилось — не пишется
  assert.equal((await c.req('POST', '/api/me/consent', { cookies: false })).status, 200);
  assert.equal((await c.req('POST', '/api/me/consent', { cookies: 'yes' })).json.error.code, 'invalid_request');
  const log = (await c.req('GET', '/api/me/export')).json.consents.filter((x: { doc: string }) => x.doc === 'cookies');
  assert.deepEqual(
    log.map((x: { version: string; granted: boolean }) => [x.version, x.granted]),
    [
      [cookiesVersion, true],
      [cookiesVersion, false],
    ],
  );

  // переключать рассылку бесконечно нельзя: не больше consentPerUserDay записей в сутки
  srv.config.limits.consentPerUserDay = 6;
  assert.equal((await c.req('POST', '/api/me/consent', { marketing: true })).status, 200); // 5-я запись
  assert.equal((await c.req('POST', '/api/me/consent', { marketing: false })).status, 200); // 6-я
  const flood = await c.req('POST', '/api/me/consent', { marketing: true });
  assert.equal(flood.status, 429);
  assert.equal(flood.json.error.code, 'rate_limited');
  const rows = () => srv.db.get<{ n: number }>('SELECT count(*) AS n FROM consents')?.n;
  assert.equal(rows(), 6);
  srv.advance(DAY);
  assert.equal((await c.req('POST', '/api/me/consent', { marketing: true })).status, 200);
  assert.equal(rows(), 7);
});

test('default nickname: from the bank of the player language, no email in it; email-like names are refused', async (t) => {
  const srv = await startServer();
  t.after(() => srv.close());
  assert.equal(srv.config.limits.nameMax, NAME_MAX);
  const c = new Client(srv.base);
  const v = await login(srv, c, 'john.smith@example.com', { lang: 'en' });
  const name: string = v.json.user.name;
  const [adj, noun] = name.split(' ');
  assert.ok(NICK_BANKS.en.adj.includes(adj) && NICK_BANKS.en.noun.includes(noun), name);
  assert.ok(!/john|smith|example/i.test(name));

  const board = await c.req('GET', '/api/scores?mode=arena');
  assert.ok(!board.text.includes('@'));

  assert.equal((await c.req('PATCH', '/api/me', { name: 'x'.repeat(NAME_MAX) })).status, 200);
  assert.equal((await c.req('PATCH', '/api/me', { name: 'x'.repeat(NAME_MAX + 1) })).json.error.code, 'invalid_name');
  const mail = await c.req('PATCH', '/api/me', { name: 'me@mail.ru' });
  assert.equal(mail.status, 400);
  assert.equal(mail.json.error.code, 'name_is_email');
  assert.equal((await c.req('PATCH', '/api/me', { name: 'Z@mbie' })).status, 200); // «@» сам по себе можно
});

test('every nickname from both banks fits the name limit and passes the server name check', async () => {
  const { parseName } = await import('../../server/validate.ts');
  for (const lang of ['ru', 'en'] as const) {
    const seen = new Set<string>();
    // перебор всех пар: pick всегда возвращает следующий индекс по кругу
    for (let n = 0; n < 4000; n++) {
      let k = n;
      const name = randomNickname(lang, (m) => {
        const i = k % m;
        k = Math.floor(k / m);
        return i;
      });
      assert.ok([...name].length <= NAME_MAX, name);
      assert.equal(parseName(name, NAME_MAX), name);
      seen.add(name);
    }
    assert.ok(seen.size > 900, `${lang}: only ${seen.size} different nicknames`);
  }
});
