#!/usr/bin/env node
// Кадры сайта: лендинг целиком на 1440 и 390 px (RU/EN), баннер cookie, центр настроек, вход (оба шага),
// аккаунт, таблица рекордов, документ, 404. Сборка отдаётся через `vite preview` с мок-API (VITE_MOCK_API=1).
// Ошибки консоли считаются провалом. Запуск после сборки:
//   npm run build && node tools/site-capture.mjs                     # intl из dist/
//   npm run build:ru && node tools/site-capture.mjs --region ru      # ru из dist-ru/
//   node tools/site-capture.mjs --only landing,login                 # часть кадров
// Кадры: .studioigor/captures/site/<region>/<имя>.png
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const region = arg('region', 'intl');
const outDir = arg('dist', region === 'ru' ? 'dist-ru' : 'dist');
const only = arg('only', '')?.split(',').filter(Boolean) ?? [];
const port = Number(arg('port', region === 'ru' ? 4391 : 4390));
const OUT = path.resolve(`.studioigor/captures/site/${region}`);
const base = `http://127.0.0.1:${port}`;
const CODE = '123456';

if (!fs.existsSync(path.join(outDir, 'index.html'))) {
  console.error(`site-capture: no ${outDir}/index.html — build first`);
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--outDir', outDir, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
  env: { ...process.env, VITE_MOCK_API: '1', VITE_REGION: region },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
const stop = () => {
  try {
    process.kill(-server.pid);
  } catch {
    /* уже остановлен */
  }
};
process.on('exit', stop);
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${base}/`)).ok) break;
  } catch {
    /* ещё не поднялся */
  }
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await chromium.launch();
const errors = [];
const choice = (r) =>
  JSON.stringify({ v: 1, region: r, policy: '2026-11-14', analytics: false, at: '2026-11-14T00:00:00Z' });

/** Новая вкладка; storage — что положить в localStorage до загрузки (по умолчанию выбор cookie уже сделан) */
async function open(width, height, { storage = { 'zombie-land.cookies': choice(region) }, touch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch });
  await ctx.addInitScript((s) => {
    if (sessionStorage.getItem('__seeded')) return;
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
    sessionStorage.setItem('__seeded', '1');
  }, storage);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  page.on('console', (m) => {
    // 400 на странице входа — нарочно неверный код в кадре login-2: браузер пишет любой ответ 4xx в консоль
    const expected = /\/login\.html/.test(page.url()) && /status of 400/.test(m.text());
    if (m.type() === 'error' && !expected) errors.push(`${page.url()}: ${m.text()}`);
  });
  return { ctx, page };
}

async function shot(page, name, full = true) {
  await page.evaluate(() => document.fonts.ready);
  if (full) {
    // картинки ниже первого экрана грузятся лениво: проехать страницу, дождаться их и вернуться наверх
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += 500) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 40));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 10000 }).catch(() => {});
  }
  await page.waitForTimeout(1000); // штамп на герое доигрывает анимацию
  // fullPage в Chromium на время снимка сбрасывает эмуляцию телефона (hover/pointer) — вместо него высокое окно
  const vp = page.viewportSize();
  if (full) {
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: vp.width, height: h });
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  if (full) await page.setViewportSize(vp);
  console.log(`ok   ${name}`);
}

/** Вход через форму: email, галочки, код из мока */
async function login(page, email = 'tester@example.com', lang = 'en') {
  await page.goto(`${base}/login.html?lang=${lang}`);
  await page.fill('input[type=email]', email);
  for (const box of await page.$$('.checks input[required]')) await box.check();
  await page.click('form [type=submit]');
  await page.waitForSelector('input[autocomplete=one-time-code]');
}

const want = (n) => only.length === 0 || only.some((o) => n.startsWith(o));

for (const lang of ['ru', 'en']) {
  if (want('landing')) {
    for (const [w, h, tag, touch] of [
      [1440, 900, '1440', false],
      [390, 844, '390', true],
    ]) {
      const { ctx, page } = await open(w, h, { touch });
      await page.goto(`${base}/?lang=${lang}`);
      await shot(page, `landing-${lang}-${tag}`);
      await ctx.close();
    }
  }
}

if (want('banner')) {
  for (const [w, h, tag] of [
    [1440, 900, '1440'],
    [390, 844, '390'],
  ]) {
    const { ctx, page } = await open(w, h, { storage: {}, touch: w < 500 });
    await page.goto(`${base}/`);
    await page.waitForSelector('.cookie-banner');
    await shot(page, `banner-${tag}`, false);
    if (w > 500) {
      await page.click('[data-cookie=settings]');
      await page.waitForSelector('.cookie-center[open]');
      await shot(page, 'cookie-center', false);
    }
    await ctx.close();
  }
}

if (want('login')) {
  for (const lang of ['ru', 'en']) {
    const { ctx, page } = await open(1440, 900);
    await page.goto(`${base}/login.html?lang=${lang}`);
    await shot(page, `login-1-${lang}`);
    await page.click('form [type=submit]'); // пустая форма: ошибки
    await shot(page, `login-1-errors-${lang}`);
    await login(page, `tester-${lang}@example.com`, lang);
    await page.fill('input[autocomplete=one-time-code]', '000000');
    await page.click('form [type=submit]');
    await page.waitForSelector('.msg-error');
    await shot(page, `login-2-${lang}`);
    await ctx.close();
  }
  const { ctx, page } = await open(390, 844, { touch: true });
  await page.goto(`${base}/login.html?lang=ru`);
  await shot(page, 'login-1-ru-390');
  await ctx.close();
}

if (want('account') || want('leaderboard')) {
  for (const lang of ['ru', 'en']) {
    const { ctx, page } = await open(1440, 900);
    await login(page, `player-${lang}@example.com`, lang);
    await page.fill('input[autocomplete=one-time-code]', CODE);
    await page.click('form [type=submit]');
    await page.waitForURL(/account\.html/);
    await page.waitForSelector('[data-name-form]');
    // результат забега так же, как его отправляет игра
    await page.evaluate(() =>
      fetch('/api/scores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'arena', score: 12345, level: 4 }),
      }),
    );
    if (want('account')) await shot(page, `account-${lang}`);
    if (want('leaderboard')) {
      await page.goto(`${base}/leaderboard.html?lang=${lang}`);
      await page.waitForSelector('.board-table, .board-state');
      await shot(page, `leaderboard-${lang}`);
      await page.click('[data-mode=city]');
      await page.waitForSelector('.board-table, .board-state');
      await shot(page, `leaderboard-city-${lang}`);
    }
    await ctx.close();
  }
  const { ctx, page } = await open(390, 844, { touch: true });
  await page.goto(`${base}/leaderboard.html?lang=ru`);
  await page.waitForSelector('.board-table, .board-state');
  await shot(page, 'leaderboard-ru-390');
  await ctx.close();
}

if (want('doc')) {
  const docs = region === 'ru' ? ['privacy', 'consent', 'cookies', 'terms'] : ['privacy', 'cookies', 'terms'];
  for (const d of docs)
    for (const lang of ['ru', 'en']) {
      const { ctx, page } = await open(1440, 900);
      await page.goto(`${base}/legal/${d}.html?lang=${lang}`);
      await shot(page, `doc-${d}-${lang}`);
      await ctx.close();
    }
  const { ctx, page } = await open(390, 844, { touch: true });
  await page.goto(`${base}/legal/cookies.html?lang=ru`);
  await shot(page, 'doc-cookies-ru-390');
  await ctx.close();
}

if (want('404')) {
  const { ctx, page } = await open(1440, 900);
  await page.goto(`${base}/404.html?lang=ru`);
  await shot(page, '404-ru');
  await ctx.close();
}

await browser.close();
stop();
if (errors.length) {
  console.error(`\n${errors.length} console/page errors:\n${errors.slice(0, 20).join('\n')}`);
  process.exit(1);
}
console.log(`\nframes in ${path.relative(process.cwd(), OUT)}/`);
process.exit(0);
