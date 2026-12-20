// Дымовая проверка в настоящем браузере: каждая сцена и режим запускаются из сборки dist/
// и работают несколько секунд без ошибок в консоли; страницы сайта открываются без ошибок.
// Страницы, которые ходят в API, открываются в vite preview с моком API (без сервера браузер сам пишет
// в консоль про неудачные запросы). Запуск: npm run smoke
// Другой движок: node tools/smoke.mjs --browser firefox|webkit (кадры — в .studioigor/captures/smoke-<движок>/)
import { spawnSync } from 'node:child_process';

const bi = process.argv.indexOf('--browser');
const browser = bi > 0 ? process.argv[bi + 1] : 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(browser)) throw new Error('--browser chromium|firefox|webkit');
const OUT = `.studioigor/captures/smoke${browser === 'chromium' ? '' : `-${browser}`}`;

const pages = [
  ['menu', '/play.html?lang=ru', null],
  ['menu-en', '/play.html?lang=en', null],
  ['combat', '/play.html?gym=combat&seed=1&lang=ru', 'tools/inputs/combat.json'],
  ['level', '/play.html?gym=level&seed=3&lang=ru', 'tools/inputs/level.json'],
  ['level-l5', '/play.html?gym=level&seed=9&lang=en&level=5', 'tools/inputs/level.json'],
  ['crates', '/play.html?gym=level&seed=3&lang=ru&state=crates', 'tools/inputs/crates.json'],
  ['deal', '/play.html?gym=level&seed=3&lang=en&state=deal', 'tools/inputs/deal.json'],
  ['boss-truck', '/play.html?gym=boss&seed=2&level=4&lang=ru', 'tools/inputs/boss.json'],
  ['boss-cyborg', '/play.html?gym=boss&seed=4&level=4&lang=en', 'tools/inputs/boss.json'],
  ['city', '/play.html?gym=city&seed=14&level=1&lang=ru', 'tools/inputs/city.json'],
  ['city-key', '/play.html?gym=city&seed=14&level=2&lang=en&state=key', 'tools/inputs/city.json'],
  ['city-door', '/play.html?gym=city&seed=7&level=3&lang=ru&state=door', 'tools/inputs/city.json'],
  ['city-boss', '/play.html?gym=city&seed=14&level=6&lang=en&state=boss', 'tools/inputs/city.json'],
  ['city-clear', '/play.html?gym=city&seed=3&level=4&lang=ru&state=clear', null],
  ['city-dead', '/play.html?gym=city&seed=14&level=1&lang=en&state=dead', null],
  ['pause', '/play.html?gym=level&seed=3&lang=ru', 'tools/inputs/pause.json'],
  ['exit', '/play.html?gym=level&seed=3&lang=ru&state=exit', null],
  ['poi-ambush', '/play.html?gym=city&seed=1&level=1&lang=ru&state=poi&poi=ambush', 'tools/inputs/poi-ambush.json'],
  ['poi-shortcut', '/play.html?gym=city&seed=1&level=2&lang=en&state=poi&poi=shortcut', 'tools/inputs/poi-shortcut.json'],
  ['poi-dark', '/play.html?gym=city&seed=3&level=3&lang=ru&state=poi&poi=dark', 'tools/inputs/poi-dark.json'],
  ['city-shake', '/play.html?gym=city&seed=14&lang=ru&level=3', 'tools/inputs/city-shake.json'],
  ['city-upgrade', '/play.html?gym=city&seed=14&lang=en&level=2&state=upgrade&ups=hp:1', 'tools/inputs/city-upgrade.json'],
  ['city-halves', '/play.html?gym=city&seed=14&lang=ru&level=2&state=key&goal=halves', 'tools/inputs/city-goal-walk.json'],
  ['city-carrier', '/play.html?gym=city&seed=14&lang=ru&level=3&state=key&goal=carrier', 'tools/inputs/city-goal-walk.json'],
  ['city-switches', '/play.html?gym=city&seed=14&lang=ru&level=4&state=key&goal=switches', 'tools/inputs/city-goal-hit.json'],
  ['city-fog', '/play.html?gym=city&seed=14&lang=ru&level=3&weather=fog', 'tools/inputs/city-weather.json'],
  ['city-curfew', '/play.html?gym=city&seed=14&lang=en&level=3&weather=curfew', 'tools/inputs/city-weather.json'],
  ['city-fair', '/play.html?gym=city&seed=14&lang=ru&level=3&weather=fair', 'tools/inputs/city-weather.json'],
  ['city-rain', '/play.html?gym=city&seed=14&lang=en&level=3&weather=rain', 'tools/inputs/city-weather.json'],
  ['dead', '/play.html?gym=level&seed=3&lang=ru&state=dead', null],
];

// [имя, адрес, нужен ли мок API]
const MOCK_PORT = 4392;
const site = [
  ['site-landing-ru', '/?lang=ru', false],
  ['site-landing-en', '/?lang=en', false],
  ['site-changelog-ru', '/changelog.html?lang=ru', false],
  ['site-changelog-en', '/changelog.html?lang=en', false],
  ['site-login', '/login.html?lang=ru', true],
  ['site-account', '/account.html?lang=en', true],
  ['site-leaderboard', '/leaderboard.html?lang=ru', true],
  ['site-leaderboard-city', '/leaderboard.html?mode=city&lang=en', true],
  ['site-terms', '/legal/terms.html?lang=ru', false],
  ['site-privacy', '/legal/privacy.html?lang=en', false],
  ['site-cookies', '/legal/cookies.html?lang=ru', false],
  ['site-404', '/404.html?lang=en', false],
];

let failed = 0;
for (const [name, url, mock] of site) {
  const args = ['tools/capture.mjs', '--browser', browser, '--out', `${OUT}/${name}`, '--duration', '1', '--every', '1'];
  if (mock)
    args.push('--serve', `VITE_MOCK_API=1 npx vite preview --port ${MOCK_PORT} --strictPort --host 127.0.0.1`, '--url', `http://127.0.0.1:${MOCK_PORT}${url}`);
  else args.push('--dir', 'dist', '--url', url);
  const r = spawnSync('node', args, { encoding: 'utf8' });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(10)} ${url}`);
  if (!ok) console.log((r.stdout + r.stderr).trim().split('\n').slice(-6).join('\n'));
}

for (const [name, url, inputs] of pages) {
  const args = [
    'tools/capture.mjs',
    '--browser',
    browser,
    '--dir',
    'dist',
    '--url',
    url,
    '--out',
    `${OUT}/${name}`,
    '--duration',
    '4',
    '--every',
    '2',
  ];
  if (inputs) args.push('--inputs', inputs);
  if (name.startsWith('menu')) args.push('--duration', '1');
  else args.push('--wait-for', 'window.__GAME__?.ready');
  const r = spawnSync('node', args, { encoding: 'utf8' });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(10)} ${url}`);
  if (!ok) console.log((r.stdout + r.stderr).trim().split('\n').slice(-6).join('\n'));
}
console.log(
  failed
    ? `\n${failed} of ${pages.length + site.length} pages failed (${browser})`
    : `\nall ${pages.length + site.length} pages run without console errors (${browser}) — frames in ${OUT}/`,
);
process.exit(failed ? 1 : 0);
