// Сквозная проверка сайта на настоящем сервере: вход по коду из письма-заглушки, аккаунт, рекорд из меню игры.
// Запуск: сервер уже поднят (см. server/README.md), затем
//   node tools/site-e2e.mjs http://127.0.0.1:8799 [out] [--browser chromium|firefox|webkit] [--outbox dir] [--insecure]
// --browser   движок Playwright (по умолчанию chromium)
// --outbox    каталог писем сервера (OUTBOX_DIR), по умолчанию server/.outbox
// --insecure  доверять самоподписанному сертификату (локальный https-прокси, tools/https-check.mjs)
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import * as playwright from 'playwright';

const positional = [];
const flags = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--insecure') flags.insecure = true;
  else if (a === '--browser' || a === '--outbox') flags[a.slice(2)] = process.argv[++i];
  else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
  else positional.push(a);
}
const base = positional[0] ?? 'http://127.0.0.1:8787';
const engine = flags.browser ?? 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(engine))
  throw new Error(`--browser chromium|firefox|webkit, got ${engine}`);
const out = positional[1] ?? `.studioigor/captures/site-e2e${engine === 'chromium' ? '' : `-${engine}`}`;
const outbox = flags.outbox ?? process.env.OUTBOX_DIR ?? 'server/.outbox';
mkdirSync(out, { recursive: true });

const lastCode = () => {
  const files = readdirSync(outbox)
    .filter((f) => f.endsWith('.eml'))
    .sort();
  const eml = readFileSync(path.join(outbox, files[files.length - 1]), 'utf8');
  const body = Buffer.from(
    eml
      .split(/\r?\n\r?\n/)
      .slice(1)
      .join('')
      .replace(/\s/g, ''),
    'base64',
  ).toString('utf8');
  return body.match(/\b(\d{6})\b/)[1];
};

const browser = await playwright[engine].launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  ignoreHTTPSErrors: !!flags.insecure,
});
const page = await context.newPage();
const errors = [];
// Firefox пишет ошибку, когда переход на следующую страницу обрывает загрузку шрифта
// (status=2152398850 — NS_BINDING_ABORTED); шрифт при этом исправен — сценарий просто быстро уходит со страницы
const aborted = /status=2152398850\b/;
page.on('console', (m) => m.type() === 'error' && !aborted.test(m.text()) && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) });
const step = (s) => console.log('ok  ', s);

await page.goto(`${base}/login.html?lang=ru`);
// баннер cookie может перекрывать форму
const accept = page.locator('[data-cookie-accept], .cookie-banner button').first();
if (await accept.isVisible().catch(() => false)) await accept.click();
await page.fill('#login-email', `e2e${Date.now()}@example.com`);
for (const box of await page.locator('input[type=checkbox][required]').all()) await box.check();
await shot('1-login');
await page.locator('form button[type=submit]').first().click();
await page.waitForSelector('#login-code');
step(`code requested (${engine})`);
await page.fill('#login-code', lastCode());
await shot('2-code');
await page.locator('form button[type=submit]').first().click();
await page.waitForURL(/account|play|index|\/$/, { timeout: 10000 });
step(`signed in → ${new URL(page.url()).pathname}`);

// cookie сессии: недоступна скриптам, не уходит с чужих сайтов, по https — только по https
const session = (await context.cookies(base)).find((c) => c.name === 'zl_session');
if (!session) throw new Error('no zl_session cookie after sign-in');
const wantSecure = base.startsWith('https:');
if (!session.httpOnly || session.sameSite !== 'Lax' || session.secure !== wantSecure) {
  throw new Error(`zl_session flags: ${JSON.stringify(session)}`);
}
if ((await page.evaluate(() => document.cookie)).includes('zl_session')) throw new Error('zl_session visible to JS');
step(`cookie zl_session: HttpOnly, SameSite=Lax${wantSecure ? ', Secure' : ''}`);

await page.goto(`${base}/account.html?lang=ru`);
await page.waitForLoadState('networkidle');
await shot('3-account');
const me = await page.evaluate(() => fetch('/api/me').then((r) => r.json()));
if (!me.user) throw new Error('not signed in on the server');
step(`account: ${me.user.name}, region ${me.region}`);

const posted = await page.evaluate(() =>
  fetch('/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'arena', score: 4321, level: 4 }),
  }).then((r) => r.json()),
);
if (!posted.ok) throw new Error(`score rejected: ${JSON.stringify(posted)}`);
await page.goto(`${base}/leaderboard.html?lang=ru`);
await page.waitForLoadState('networkidle');
await shot('4-leaderboard');
if (!(await page.locator('main, body').first().innerText()).replace(/\D/g, '').includes('4321'))
  throw new Error('score is not on the leaderboard page');
step('score is on the leaderboard');

await page.goto(`${base}/play.html?lang=ru`);
await page.waitForTimeout(1500);
await shot('5-game-menu');
step('game menu opened');

// Первый выход имитирует сбой сети, второй должен завершить реальную сессию.
await page.goto(`${base}/account.html?lang=ru`);
const logout = page.locator('[data-logout]');
await logout.waitFor();
await page.evaluate(() => {
  const request = window.fetch;
  window.fetch = (input, init) => {
    if (input === '/api/auth/logout') {
      window.fetch = request;
      return Promise.reject(new TypeError('simulated network error'));
    }
    return request(input, init);
  };
});
await logout.click();
await page.locator('[data-name-form] [role=alert]').waitFor();
if (!(await page.evaluate(() => localStorage.getItem('zombie-land.account')))) throw new Error('lost account on failed sign-out');
await logout.click();
await page.waitForURL(`${base}/`);
const signedOut = await page.evaluate(async () =>
  !(await (await fetch('/api/me')).json()).user && !localStorage.getItem('zombie-land.account'),
);
if (!signedOut) throw new Error('sign-out retry did not close the session');
step('failed sign-out keeps the account visible, retry ends the session');

await browser.close();
if (errors.length) {
  console.log('console errors:\n' + errors.join('\n'));
  process.exit(1);
}
console.log(`done — frames in ${out}`);
