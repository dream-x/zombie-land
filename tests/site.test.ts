// Сайт без браузера: версии документов и регионы, выбор cookie, клиент API на моке, отправка результатов игры.
import { beforeEach, expect, test, vi } from 'vitest';
import { clearAccount, loadAccount, refreshAccount, reportScore, saveAccount } from '../src/core/account';
import { NAME_MAX } from '../src/core/nickname';
import { createApi, normalizeBoard, type Consent } from '../site/api';
import { allowed, markSynced, needsSync, readChoice, saveChoice, type KV } from '../site/consent';
import { createChoiceSync } from '../site/consentSync';
import { operatorFor, siteOrigin, unfilled } from '../site/ctx';
import { version } from '../package.json';
import { AUTHOR_EMAIL } from '../src/core/contact';
import { releases, renderChangelog } from '../site/pages/changelog';
import { renderStatic } from '../site/render';
import { legalDoc } from '../site/legal/docs';
import { STORAGE } from '../site/legal/kit';
import { createMockApi, MOCK_CODE, mockFetch } from '../site/mock/api';
import { safeNext } from '../site/pages/login';
import { DOC_VERSIONS, docsFor, requiredConsents, versionMismatches, type Region } from '../site/region';

let store: Map<string, string>;
const kv: KV = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, v),
  removeItem: (k) => void store.delete(k),
};
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', kv);
});

// Сервер пишет версии в журнал согласий: сайт должен показывать те же редакции (после слияния с server/)
const serverConfig = import.meta.glob<{ REGIONS: Record<Region, { legal: Record<string, unknown> }> }>('../server/config.ts', {
  eager: true,
});

test('site_regions_documents_and_versions', () => {
  expect(docsFor('ru')).toEqual(['terms', 'privacy', 'consent', 'cookies']);
  expect(docsFor('intl')).toEqual(['terms', 'privacy', 'cookies']);
  expect(requiredConsents('ru')).toEqual(['terms', 'privacy', 'pd']);
  expect(requiredConsents('intl')).toEqual(['terms', 'privacy']);
  expect(DOC_VERSIONS.intl.consent).toBeUndefined();
  expect(versionMismatches('ru', { termsVersion: 'other', pdVersion: DOC_VERSIONS.ru.consent?.version })).toEqual([
    `terms: ${DOC_VERSIONS.ru.terms?.version} ≠ other`,
  ]);
  for (const mod of Object.values(serverConfig))
    for (const region of ['ru', 'intl'] as const) expect(versionMismatches(region, mod.REGIONS[region].legal)).toEqual([]);
});

test('site_cookie_choice_is_asked_again_when_policy_or_region_changes', () => {
  expect(readChoice(kv, 'intl')).toBeNull();
  expect(allowed(null)).toBe(false); // до ответа необязательное не включается
  const c = saveChoice(kv, 'intl', false, new Date('2026-11-14T10:00:00Z'));
  expect(c).toMatchObject({ all: false, synced: '' });
  expect(allowed(c)).toBe(false); // «Только необходимые»
  expect(readChoice(kv, 'intl')).toMatchObject({ region: 'intl', all: false, policy: DOC_VERSIONS.intl.cookies?.version });
  expect(readChoice(kv, 'ru')).toBeNull(); // другая версия сайта — другой баннер
  expect(allowed(saveChoice(kv, 'intl', true))).toBe(true); // «Согласен»
  const saved = JSON.parse(store.get('zombie-land.cookies')!);
  store.set('zombie-land.cookies', JSON.stringify({ ...saved, policy: '1999-01-01' }));
  expect(readChoice(kv, 'intl')).toBeNull(); // новая редакция политики — спросить снова
  store.set('zombie-land.cookies', JSON.stringify({ ...saved, v: 1, analytics: false }));
  expect(readChoice(kv, 'intl')).toBeNull(); // ответ старого баннера (переключатель аналитики) — спросить снова
  store.set('zombie-land.cookies', '{broken');
  expect(readChoice(kv, 'intl')).toBeNull();
  expect(readChoice(null, 'intl')).toBeNull();
});

test('site_cookie_choice_is_sent_to_the_consent_log_once_per_account', async () => {
  const choice = saveChoice(kv, 'ru', true);
  expect(needsSync(choice, null)).toBe(false); // не вошёл — некуда записывать
  expect(needsSync(choice, 'u-1')).toBe(true);
  const synced = markSynced(kv, choice, 'u-1');
  expect(needsSync(readChoice(kv, 'ru'), 'u-1')).toBe(false);
  expect(needsSync(synced, 'u-2')).toBe(true); // другой аккаунт в том же браузере
  expect(needsSync(saveChoice(kv, 'ru', false), 'u-1')).toBe(true); // ответ изменился

  const mock = createMockApi({ region: 'ru', seedDemo: false });
  const api = createApi(mockFetch(mock));
  await api.requestCode('c@d.ru', 'ru', { terms: true, privacy: true, pd: true });
  await api.verify('c@d.ru', MOCK_CODE);
  expect((await api.consent({ cookies: false })).ok).toBe(true);
  const user = [...mock.users.values()].find((u) => u.email === 'c@d.ru')!;
  expect(user.consents.at(-1)).toMatchObject({ doc: 'cookies', version: DOC_VERSIONS.ru.cookies?.version, granted: false });
});

test('site_api_login_rename_scores_delete_on_mock', async () => {
  const api = createApi(mockFetch(createMockApi({ region: 'intl' })));
  const cfg = await api.config();
  expect(cfg.ok && cfg.data.features.requiredConsents).toEqual(['terms', 'privacy']);

  const noPrivacy = await api.requestCode('a@b.co', 'en', { terms: true } as Consent);
  expect(noPrivacy).toMatchObject({ ok: false, status: 400, code: 'consent_required', extra: { missing: ['privacy'] } });
  expect(await api.requestCode('not-an-email', 'en', { terms: true, privacy: true })).toMatchObject({ code: 'invalid_email' });
  expect((await api.requestCode('Night@Shift.io', 'en', { terms: true, privacy: true })).ok).toBe(true);

  expect(await api.verify('night@shift.io', '000000')).toMatchObject({ code: 'code_invalid', extra: { attemptsLeft: 4 } });
  const v = await api.verify('night@shift.io', MOCK_CODE);
  expect(v.ok && v.data.user.email).toBe('night@shift.io');
  // ник по умолчанию — случайный, не из адреса почты (раньше мок брал «night» из адреса)
  expect(v.ok && v.data.user.name).not.toMatch(/night|shift|@/i);
  expect(v.ok && v.data.user.name).toMatch(/^[A-Z][A-Za-z-]+ [A-Z][a-z]+$/);
  const me = await api.me();
  expect(me.ok && me.data.user?.needsConsent).toBe(false);

  expect(await api.rename('x'.repeat(NAME_MAX + 1))).toMatchObject({ code: 'invalid_name', extra: { max: NAME_MAX } });
  expect(await api.rename('night@shift.io')).toMatchObject({ code: 'name_is_email' });
  const r = await api.rename('<b>Ночь</b>');
  expect(r.ok && r.data.user.name).toBe('<b>Ночь</b>'); // сервер хранит как есть — экранирует вывод

  expect(await api.submitScore({ mode: 'arena', score: 999_999, level: 9 })).toMatchObject({ ok: true, data: { improved: true } });
  const board = await api.scores('arena');
  expect(board.ok && board.data.rows[0]).toMatchObject({ rank: 1, name: '<b>Ночь</b>', score: 999_999, me: true });
  expect(board.ok && board.data.me).toMatchObject({ rank: 1, score: 999_999 });

  expect(await api.deleteAccount('someone@else.io')).toMatchObject({ code: 'confirm_mismatch' });
  expect((await api.deleteAccount('NIGHT@shift.io')).ok).toBe(true);
  const after = await api.me();
  expect(after.ok && after.data.user).toBeNull();
  expect(await api.rename('ghost')).toMatchObject({ status: 401, code: 'unauthorized' });
});

test('site_api_ru_needs_pd_consent_and_resend_is_rate_limited', async () => {
  let t = 1_000_000;
  const api = createApi(mockFetch(createMockApi({ region: 'ru', now: () => t })));
  expect(await api.requestCode('a@b.ru', 'ru', { terms: true, privacy: true })).toMatchObject({
    code: 'consent_required',
    extra: { missing: ['pd'] },
  });
  expect((await api.requestCode('a@b.ru', 'ru', { terms: true, privacy: true, pd: true })).ok).toBe(true);
  t += 15_000;
  expect(await api.requestCode('a@b.ru', 'ru', { terms: true, privacy: true, pd: true })).toMatchObject({
    status: 429,
    code: 'rate_limited',
    extra: { retryAfter: 45 },
  });
});

test('site_api_without_server_is_unavailable_not_a_crash', async () => {
  const down = createApi(() => Promise.reject(new TypeError('fetch failed')));
  expect(await down.me()).toMatchObject({ ok: false, status: 0, code: 'unavailable' });
  const proxy = createApi(async () => new Response('Bad gateway', { status: 502 }));
  expect(await proxy.config()).toMatchObject({ code: 'unavailable' });
  const staticHost = createApi(async () => new Response('<!doctype html>', { status: 404, headers: { 'Content-Type': 'text/html' } }));
  expect(await staticHost.scores('city')).toMatchObject({ code: 'unavailable' });
  // мусор вместо таблицы не ломает страницу
  expect(normalizeBoard({ scores: [null, { name: 5, score: 'x' }], me: { rank: 0 } })).toEqual({
    rows: [{ rank: 1, name: '', score: 0, level: 0, at: '', meta: {}, me: false }],
    me: null,
  });
});

test('game_report_score_only_with_account_and_silently_offline', async () => {
  const spy = vi.fn(() => Promise.reject(new TypeError('fetch failed')));
  expect(await reportScore({ mode: 'arena', score: 500, level: 3 }, spy)).toBe('not-sent');
  expect(spy).not.toHaveBeenCalled(); // без входа игра в сеть не ходит

  saveAccount({ id: 'u-1', name: 'Прораб' });
  expect(await reportScore({ mode: 'arena', score: 500, level: 3 }, spy)).toBe('not-sent');
  expect(await reportScore({ mode: 'arena', score: 600, level: 3 }, spy)).toBe('not-sent');
  expect(spy).toHaveBeenCalledTimes(2); // новый забег повторяет попытку после сбоя

  const mock = createMockApi({ region: 'intl', seedDemo: false });
  const f = mockFetch(mock);
  const api = createApi(f);
  await api.requestCode('p@r.ab', 'ru', { terms: true, privacy: true });
  await api.verify('p@r.ab', MOCK_CODE);
  const city = { mode: 'city', score: 4200, level: 3, meta: { cleared: 2, city: 'Мычалинка-3' } } as const;
  expect(await reportScore(city, f)).toBe('sent');
  expect(mock.scores[0]).toMatchObject({ mode: 'city', score: 4200, level: 3, meta: { cleared: 2, city: 'Мычалинка-3' } });

  await api.logout();
  expect(await reportScore({ mode: 'arena', score: 10, level: 1 }, f)).toBe('not-sent');
  expect(loadAccount()).toBeNull(); // 401: сессия кончилась — игра снова локальная
  clearAccount();
});

test('site_operator_placeholders_block_release_and_next_is_local_only', () => {
  for (const region of ['ru', 'intl'] as const) {
    const draft = { ...operatorFor(region), name: '[[NAME]]', siteUrl: '[[DOMAIN]]' };
    expect(unfilled(draft)).toEqual(expect.arrayContaining(['name', 'siteUrl']));
    expect(siteOrigin(draft)).toBe('https://[[DOMAIN]]');
    const filled = { name: 'Test', email: 'test@example.org', siteUrl: 'https://example.org/' };
    expect(unfilled(filled)).toEqual([]);
    expect(siteOrigin(filled)).toBe('https://example.org');
    expect(unfilled({ ...filled, siteUrl: 'example.org' })).toContain('siteUrl');
  }
  expect(safeNext('/play.html')).toBe('/play.html');
  expect(safeNext('/leaderboard.html?mode=city')).toBe('/leaderboard.html?mode=city');
  expect(safeNext('//evil.example/')).toBe('/account.html');
  expect(safeNext('javascript:alert(1)')).toBe('/account.html');
  expect(safeNext('https://evil.example')).toBe('/account.html');
  expect(safeNext(null)).toBe('/account.html');
});

// Политика cookie обязана перечислять всё, что реально пишется в браузер: ключ появился в коде — тест напомнит
const sources = import.meta.glob<string>(['../src/**/*.ts', '../site/**/*.ts', '!../site/legal/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

test('site_legal_docs_render_and_cookie_policy_lists_every_storage_key', () => {
  const listed = new Set(STORAGE.map((r) => r.key));
  const used = new Set(Object.values(sources).flatMap((src) => src.match(/zombie-land\.[A-Za-z]+(?=['"`])/g) ?? []));
  used.add('zl_session');
  expect([...used].filter((k) => !listed.has(k))).toEqual([]);
  expect([...listed].filter((k) => !used.has(k))).toEqual([]);

  for (const region of ['ru', 'intl'] as const)
    for (const lang of ['ru', 'en'] as const)
      for (const doc of ['terms', 'privacy', 'cookies', 'consent'] as const) {
        const d = legalDoc(doc, lang, region, operatorFor(region));
        if (doc === 'consent' && region === 'intl') {
          expect(d).toBeNull();
          continue;
        }
        expect(d?.sections.length).toBeGreaterThan(3);
        const html = d!.sections.map((s) => s.html).join('');
        expect(html.includes('class="ph"')).toBe(html.includes('[[ОПЕРАТОР:'));
        expect(html).not.toMatch(/undefined|\[object/);
        if (doc === 'cookies') for (const k of listed) expect(html.replaceAll('<wbr>', '')).toContain(k); // <wbr> — перенос после точки в ключе
      }
});

test('a late cookie response never overwrites a newer decision', async () => {
  saveAccount({ id: 'u-1', name: 'Прораб' });
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writes: boolean[] = [];
  const sync = createChoiceSync({
    async consent(body) {
      writes.push(body.cookies!);
      if (writes.length === 1) await first;
      return { ok: true, status: 200, data: { user: { id: 'u-1', name: 'Прораб', email: 'user@example.com' } } };
    },
  });
  const at = new Date();
  saveChoice(kv, 'intl', true, at);
  const a = sync('intl');
  await Promise.resolve();
  saveChoice(kv, 'intl', false, at);
  const b = sync('intl');
  expect(writes).toEqual([true]);
  release();
  await Promise.all([a, b]);
  expect(writes).toEqual([true, false]);
  expect(readChoice(kv, 'intl')).toMatchObject({ all: false, synced: 'u-1' });
});

test('late account responses cannot undo logout or clear a newer account', async () => {
  saveAccount({ id: 'old', name: 'Old' });
  const refresh = refreshAccount(async () => Response.json({ user: { id: 'old', name: 'Old' } }));
  clearAccount();
  expect(await refresh).toBeNull();
  expect(loadAccount()).toBeNull();

  saveAccount({ id: 'old', name: 'Old' });
  const submit = reportScore({ mode: 'arena', score: 200, level: 1 }, async () => new Response(null, { status: 401 }));
  saveAccount({ id: 'new', name: 'New' });
  expect(await submit).toBe('not-sent');
  expect(loadAccount()?.id).toBe('new');
});

test('public changelog matches this build, links to the mobile guide and displays the contact alias', () => {
  expect(releases[0].version).toBe(version);
  expect(new Set(releases.map((r) => r.version)).size).toBe(releases.length);
  for (const lang of ['ru', 'en'] as const) {
    const ctx = { lang, region: 'intl' as const, op: operatorFor('intl'), draft: true, build: { version, commit: 'test', date: '2026-12-20' } };
    const html = renderChangelog(ctx);
    expect(html).toContain('mailto:' + AUTHOR_EMAIL);
    expect(html).toContain('/?lang=' + lang + '#mobile');
    for (const r of releases) expect(html).toContain('id="v' + r.version + '"');
    const { body } = renderStatic('landing', ctx);
    expect(body).toContain('id="mobile"');
    expect(body).toContain('href="/changelog.html?lang=' + lang + '"');
    expect(body).toContain('mailto:' + AUTHOR_EMAIL);
  }
});
