// Тест сенсорного управления в эмуляции телефона. Касания настоящие (CDP), попадание проверяется честно:
// если кнопку перекрывает другой слой, палец уйдёт в него — и тест упадёт.
//   npm run touch                      собирает игру и проверяет сборку
//   node tools/touch-check.mjs <адрес>  проверяет запущенный сайт (http://localhost:5173, https://zombiezavod.lol)
// Кадры при падении — .studioigor/captures/touch/
import { chromium } from 'playwright';

import { spawn } from 'node:child_process';

// без адреса — сам поднимает готовую сборку (dist/) через vite preview
let base = process.argv[2]?.replace(/\/+$/, '');
let server = null;
if (!base) {
  const port = 4183;
  base = `http://127.0.0.1:${port}`;
  // vite запускается напрямую, не через npx: иначе kill() достаётся обёртке, а сам сервер остаётся жить
  let died = false;
  server = spawn('node_modules/.bin/vite', ['preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore', env: { ...process.env, VITE_MOCK_API: '1' } });
  server.on('exit', () => { died = true; });
  for (let i = 0; ; i++) {
    if (died) { console.error(`vite preview не запустился: порт ${port} занят или нет сборки (npm run build)`); process.exit(1); }
    try { if ((await fetch(`${base}/play.html`)).ok) break; } catch { /* ещё не поднялся */ }
    if (i > 60) { server.kill(); console.error('vite preview не поднялся — нужна сборка: npm run build'); process.exit(1); }
    await new Promise((r) => setTimeout(r, 250));
  }
}
const out = '.studioigor/captures/touch';
const fails = [];
let passed = 0;
let browser = null;
try {
browser = await chromium.launch();

async function phone() {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
  return {
    page, errors, ctx,
    open: async (q) => { await page.goto(`${base}/play.html?lang=ru&${q}`); await page.waitForFunction(() => document.querySelector('.menu-play') || window.__GAME__?.ready, null, { timeout: 20000 }); await page.waitForTimeout(600); },
    peek: () => page.evaluate(() => window.__GAME__?.peek?.() ?? null),
    /** Касание в центр элемента: возвращает, что на самом деле оказалось под пальцем */
    tap: async (sel, nth = 0) => {
      const el = page.locator(sel).nth(nth);
      await el.waitFor({ state: 'visible', timeout: 8000 });
      const b = await el.boundingBox();
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      const hit = await page.evaluate(([s, n, px, py]) => {
        const want = document.querySelectorAll(s)[n];
        const got = document.elementFromPoint(px, py);
        return want && got && (want === got || want.contains(got)) ? null : got ? `${got.tagName.toLowerCase()}#${got.id}.${String(got.className)}` : 'ничего';
      }, [sel, nth, x, y]);
      await send('touchStart', [[x, y, 9]]); await send('touchEnd', []);
      await page.waitForTimeout(350);
      return hit; // null — попали
    },
    sticks: async (pts, ms) => { await send('touchStart', pts.map(([x, y, , , id]) => [x, y, id])); await send('touchMove', pts.map(([, , x, y, id]) => [x, y, id])); await page.waitForTimeout(ms); },
    lift: async () => { await send('touchEnd', []); await page.waitForTimeout(150); },
    shot: (name) => page.screenshot({ path: `${out}/fail-${name}.png` }).catch(() => {}),
    close: () => ctx.close(),
  };
}

async function test(name, fn) {
  let ph = null;
  try {
    ph = await phone();
    await fn(ph);
    if (ph.errors.length) throw new Error(`ошибки страницы: ${ph.errors.join(' | ')}`);
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    fails.push(name);
    await ph?.shot(name.replace(/[^a-zа-я0-9]+/gi, '-').slice(0, 40));
    console.log(`  ✗ ${name}\n      ${String(e.message ?? e).split('\n')[0]}`);
  }
  await ph?.close();
}
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const hitOk = (hit, what) => ok(hit === null, `палец на «${what}» попал в ${hit}`);
const until = async (ph, fn, msg, ms = 6000) => {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return;
    if (Date.now() - t0 > ms) throw new Error(msg);
    await ph.page.waitForTimeout(150);
  }
};

console.log(`сенсорное управление: ${base}`);

await test('меню: «Играть» пальцем запускает забег', async (ph) => {
  await ph.open('bot=1');
  ok(await ph.page.evaluate(() => document.documentElement.classList.contains('touch')), 'сенсорный режим не включился');
  hitOk(await ph.tap('.menu-play'), 'Играть');
  await until(ph, async () => (await ph.peek())?.scene === 'level', 'забег не начался');
  ok(await ph.page.locator('#touch .tbtns button').first().isVisible(), 'кнопки E / пауза не видны в игре');
});

await test('телефон: в памятке видны жесты и можно вернуться к игре', async (ph) => {
  await ph.page.setViewportSize({ width: 568, height: 320 });
  await ph.open('bot=1');
  hitOk(await ph.tap('.menu-howto-btn'), 'Как играть');
  ok(await ph.page.locator('.phone-help').isVisible(), 'нет памятки для телефона');
  hitOk(await ph.tap('.howto-back'), 'Понятно');
  hitOk(await ph.tap('.menu-play'), 'Играть');
  await until(ph, async () => (await ph.peek())?.scene === 'level', 'после памятки игра не запустилась');
});

await test('левый стик ведёт героя, правый стреляет', async (ph) => {
  await ph.open('gym=level&seed=3&bot=1');
  const a = await ph.peek();
  await ph.sticks([[150, 280, 215, 280, 1]], 900);
  await ph.lift();
  const m = await ph.peek();
  ok(Math.abs(m.player.x - a.player.x) > 15, `герой не сдвинулся: ${a.player.x} → ${m.player.x}`);
  hitOk(await ph.tap('.slot[data-w="uzi"]'), 'ячейка узи');
  await until(ph, async () => (await ph.peek()).player.weapon === 'uzi', 'ячейка оружия не переключила на узи');
  const before = (await ph.peek()).player.uzi;
  await ph.sticks([[700, 280, 700, 215, 2]], 900);
  ok((await ph.page.locator('#touch .stick.on').count()) === 1, 'стик прицела не показан');
  await ph.lift();
  const after = (await ph.peek()).player.uzi;
  ok(after < before, `правый стик не стреляет: патронов узи ${before} → ${after}`);
});

await test('пауза: кнопка II, «Продолжить», «Заново»', async (ph) => {
  await ph.open('gym=level&seed=3&bot=1');
  hitOk(await ph.tap('#touch [data-key="Escape"]'), 'пауза');
  await until(ph, () => ph.page.locator('.pause-ov').isVisible(), 'пауза не открылась');
  hitOk(await ph.tap('.pause-ov [data-a="resume"]'), 'Продолжить');
  await until(ph, async () => !(await ph.page.locator('.pause-ov').isVisible()), 'пауза не закрылась');
  await ph.page.waitForTimeout(1200);
  const t1 = (await ph.peek()).runTime;
  hitOk(await ph.tap('#touch [data-key="Escape"]'), 'пауза');
  hitOk(await ph.tap('.pause-ov [data-a="restart"]'), 'Заново');
  await ph.tap('.pause-ov [data-a="restart"]');
  await until(ph, async () => (await ph.peek()).runTime < t1, `«Заново» не начало новый забег (время ${t1})`);
});

await test('пауза: вкладка «Лаборатория» пальцем', async (ph) => {
  await ph.open('gym=level&seed=3&bot=1');
  hitOk(await ph.tap('#touch [data-key="Escape"]'), 'пауза');
  hitOk(await ph.tap('.pause-ov [data-tab="lab"]'), 'вкладка Лаборатория');
  await until(ph, () => ph.page.locator('.pause-ov [data-pane="lab"]').isVisible(), 'лаборатория не открылась');
});

await test('арена, смерть: «Новый забег» пальцем', async (ph) => {
  await ph.open('gym=level&seed=3&state=dead&bot=1');
  await until(ph, async () => (await ph.peek()).ui.dead, 'акт о смерти не показан', 9000);
  ok((await ph.page.locator('.run-end .tk').count()) === 2, 'на акте нет двух кнопок');
  hitOk(await ph.tap('.run-end .tk', 0), 'Новый забег');
  await until(ph, async () => { const s = await ph.peek(); return s.phase !== 'dead' && s.player.alive; }, 'новый забег не начался');
});

await test('арена, смерть: «Меню» пальцем', async (ph) => {
  await ph.open('gym=level&seed=3&state=dead&bot=1');
  await until(ph, async () => (await ph.peek()).ui.dead, 'акт о смерти не показан', 9000);
  hitOk(await ph.tap('.run-end .tk', 1), 'Меню');
  await until(ph, () => ph.page.locator('.menu-play').isVisible(), 'меню не открылось', 9000);
});

await test('города: «Выехать» с брифинга', async (ph) => {
  await ph.open('gym=city&seed=3&bot=1');
  ok((await ph.peek()).phase === 'briefing', 'нет брифинга');
  hitOk(await ph.tap('.tk'), 'Выехать');
  await until(ph, async () => (await ph.peek()).phase !== 'briefing', 'город не начался');
});

await test('города: особое поручение и приманка', async (ph) => {
  await ph.open('gym=city&seed=14&bot=1');
  hitOk(await ph.tap('.dispatch-offer', 1), 'поручение');
  await until(ph, async () => (await ph.peek()).contract?.kind === 'glass', 'талон не принят');
  hitOk(await ph.tap('.decoy-button'), 'приманка');
  await until(ph, async () => (await ph.peek()).decoy?.left > 0, 'посылка не поставлена');
});

await test('города: закрытие смены и новый рейс', async (ph) => {
  await ph.open('gym=city&seed=3&state=clear&bot=1');
  hitOk(await ph.tap('.shift-action[data-key=KeyF]'), 'Закрыть смену');
  await until(ph, async () => (await ph.peek()).ui.closed, 'смена не закрылась');
  hitOk(await ph.tap('.shift-action[data-key=KeyR]'), 'Новая смена');
  await until(ph, async () => (await ph.peek()).ui.briefing, 'новая смена не началась');
});

await test('узкий телефон: рейс дня из меню', async (ph) => {
  await ph.page.setViewportSize({ width: 667, height: 375 });
  await ph.open('bot=1');
  hitOk(await ph.tap('.menu-mode[data-mode=city]'), 'Города');
  hitOk(await ph.tap('.daily-button'), 'Рейс дня');
  await until(ph, async () => (await ph.peek())?.daily, 'рейс дня не открылся');
  hitOk(await ph.tap('.dispatch-drive'), 'На старт');
  await until(ph, async () => (await ph.peek()).contract?.status === 'active', 'нет поручения дня');
});

await test('города: вручение → улучшение → следующий город', async (ph) => {
  await ph.open('gym=city&seed=3&state=clear&bot=1');
  hitOk(await ph.tap('.tk'), 'Следующий адрес');
  hitOk(await ph.tap('.up-card', 0), 'карточка улучшения');
  await until(ph, async () => { const s = await ph.peek(); return s.level === 2 && Object.keys(s.upgrades).length > 0; }, 'улучшение не взято или город не сменился');
});

await test('города, смерть: «Заново» пальцем', async (ph) => {
  await ph.open('gym=city&seed=3&state=dead&bot=1');
  await until(ph, () => ph.page.locator('.tk').first().isVisible(), 'акт о смерти не показан', 9000);
  hitOk(await ph.tap('.tk', 0), 'Заново');
  await until(ph, async () => { const s = await ph.peek(); return s.player.alive; }, 'поход не начался заново');
});

await test('вертикально — пауза до нажатия «Продолжить»', async (ph) => {
  await ph.open('gym=level&seed=3&bot=1');
  ok(!(await ph.page.locator('#rotate').isVisible()), 'заглушка видна в горизонтальном положении');
  await ph.page.setViewportSize({ width: 390, height: 844 });
  await until(ph, () => ph.page.locator('#rotate').isVisible(), 'заглушки нет');
  await until(ph, () => ph.page.locator('.pause-ov').isVisible(), 'игра не встала на паузу');
  const frozen = (await ph.peek()).runTime;
  await ph.page.waitForTimeout(500);
  await ph.page.setViewportSize({ width: 844, height: 390 });
  await until(ph, async () => !(await ph.page.locator('#rotate').isVisible()), 'заглушка осталась');
  ok((await ph.peek()).runTime === frozen, 'игра продолжилась сама');
  hitOk(await ph.tap('.pause-ov [data-a="resume"]'), 'Продолжить');
  await until(ph, async () => (await ph.peek()).runTime > frozen, 'игра не возобновилась');
});

// компьютер: сенсорный слой не должен вмешиваться
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await page.goto(`${base}/play.html?lang=ru&gym=level&seed=3&state=dead&bot=1`);
    await page.waitForFunction(() => window.__GAME__?.peek?.()?.ui?.dead, null, { timeout: 15000 });
    ok(!(await page.evaluate(() => document.documentElement.classList.contains('touch'))), 'сенсорный режим включился на компьютере');
    ok((await page.locator('.tk').count()) === 0 && /R —/.test(await page.locator('.run-end .end-restart').innerText()), 'на компьютере подсказка клавиш изменилась');
    await page.keyboard.press('KeyR');
    await page.waitForFunction(() => window.__GAME__.peek().player.alive, null, { timeout: 6000 });
    ok(!errors.length, `ошибки страницы: ${errors.join(' | ')}`);
    passed++;
    console.log('  ✓ компьютер: подсказки клавишами, R работает');
  } catch (e) {
    fails.push('компьютер');
    await page.screenshot({ path: `${out}/fail-desktop.png` }).catch(() => {});
    console.log(`  ✗ компьютер: подсказки клавишами, R работает\n      ${String(e.message ?? e).split('\n')[0]}`);
  }
  await ctx.close();
}

} finally {
  await browser?.close();
  server?.kill();
}
console.log(fails.length ? `\nУПАЛО ${fails.length} из ${passed + fails.length}: ${fails.join('; ')}` : `\nвсе ${passed} проверок сенсорного управления прошли`);
process.exit(fails.length ? 1 : 0);
