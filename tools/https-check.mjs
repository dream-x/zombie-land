// Сервер в продакшен-режиме за локальным HTTPS-прокси (как nginx/Caddy) — повторяемая проверка:
// cookie сессии, X-Forwarded-For и TRUST_PROXY, Origin, HSTS и CSP (без нарушений на страницах сайта и в игре),
// музыка декодируется, кэш/сжатие/Range статики, сквозной вход tools/site-e2e.mjs через https.
// Всё на localhost: самоподписанный CA во временном каталоге, письма — файлами (MAIL_MODE=outbox).
//
//   npm run build && node tools/https-check.mjs [--browser chromium|firefox|webkit] [--music path/main.ogg]
//   node tools/https-check.mjs --serve [--port 8943]   — только поднять прокси и сервер для ручной проверки
//
// --music  настоящий main.ogg, если в dist/ лежит заглушка Git LFS (копируется в dist/, в git не попадает)
import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import * as playwright from 'playwright';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const engine = opt('browser', 'chromium');
const serveOnly = args.includes('--serve');
const STATIC = path.resolve('dist');
if (!fs.existsSync(path.join(STATIC, 'index.html'))) {
  console.error('no dist/index.html — run `npm run build` first');
  process.exit(2);
}

// ---------- музыка: заглушка LFS в сборке подменяется настоящим файлом ----------
const musicFile = path.join(STATIC, 'assets/music/main.ogg');
const isLfsStub = (f) =>
  fs.existsSync(f) && fs.statSync(f).size < 1024 && fs.readFileSync(f, 'utf8').startsWith('version https://git-lfs');
if (opt('music')) fs.copyFileSync(opt('music'), musicFile);
const musicReal = fs.existsSync(musicFile) && !isLfsStub(musicFile);

// ---------- сертификат: свой CA + localhost, 127.0.0.1, ::1 ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-https-'));
const ssl = (a) => spawnSync('openssl', a, { cwd: tmp, stdio: 'pipe' });
const ec = ['-sha256', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-pkeyopt', 'ec_param_enc:named_curve', '-nodes'];
ssl([
  'req',
  '-x509',
  ...ec,
  '-keyout',
  'ca.key',
  '-out',
  'ca.pem',
  '-days',
  '2',
  '-subj',
  '/CN=Zombie Land local CA',
  '-addext',
  'basicConstraints=critical,CA:TRUE',
  '-addext',
  'keyUsage=critical,keyCertSign',
]);
ssl(['req', ...ec, '-keyout', 'site.key', '-out', 'site.csr', '-subj', '/CN=localhost']);
fs.writeFileSync(path.join(tmp, 'site.ext'), 'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:0:0:0:0:0:0:0:1\n');
ssl([
  'x509',
  '-sha256',
  '-req',
  '-in',
  'site.csr',
  '-CA',
  'ca.pem',
  '-CAkey',
  'ca.key',
  '-CAcreateserial',
  '-out',
  'site.pem',
  '-days',
  '2',
  '-extfile',
  'site.ext',
]);
if (!fs.existsSync(path.join(tmp, 'site.pem'))) {
  console.error('openssl could not make a certificate');
  process.exit(2);
}
const CA = path.join(tmp, 'ca.pem');

// ---------- порты, сервер, прокси ----------
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const proxyPort = Number(opt('port', 0)) || (await freePort());
const ORIGIN = `https://localhost:${proxyPort}`;
const children = [];

async function startBackend(name, env) {
  const port = await freePort();
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const child = spawn(process.execPath, ['server/index.ts'], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      TEST_OUTBOX: '1',
      PORT: String(port),
      SECRET_KEY: randomBytes(32).toString('hex'),
      STATIC_DIR: STATIC,
      DATABASE_PATH: path.join(dir, 'db.sqlite'),
      OUTBOX_DIR: path.join(dir, 'outbox'),
      MAIL_MODE: 'outbox',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok)
        return { base, port, outbox: path.join(dir, 'outbox'), log: () => log };
    } catch {
      // ещё не поднялся
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server ${name} did not start:\n${log}`);
}

/** Обратный прокси как nginx: TLS снаружи, X-Forwarded-For дописывается адресом клиента, Proto/Host — свои */
async function startProxy(port, target) {
  const HOP = new Set([
    'connection',
    'keep-alive',
    'proxy-connection',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
  ]);
  const tlsOpts = {
    key: fs.readFileSync(path.join(tmp, 'site.key')),
    cert: fs.readFileSync(path.join(tmp, 'site.pem')),
  };
  const handler = (req, res) => {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k)) headers[k] = v;
    const client = req.socket.remoteAddress.replace(/^::ffff:/, '');
    headers['x-forwarded-for'] = req.headers['x-forwarded-for']
      ? `${req.headers['x-forwarded-for']}, ${client}`
      : client;
    headers['x-forwarded-proto'] = 'https';
    headers['x-forwarded-host'] = req.headers.host ?? '';
    const up = http.request(`${target}${req.url}`, { method: req.method, headers }, (r) => {
      const raw = [];
      for (let i = 0; i < r.rawHeaders.length; i += 2) {
        if (!HOP.has(r.rawHeaders[i].toLowerCase())) raw.push(r.rawHeaders[i], r.rawHeaders[i + 1]);
      }
      res.writeHead(r.statusCode, raw);
      r.pipe(res);
    });
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502).end('bad gateway');
      else res.destroy();
    });
    req.pipe(up);
  };
  const servers = ['127.0.0.1', '::1'].map((host) => https.createServer(tlsOpts, handler).listen(port, host));
  await Promise.all(servers.map((s) => new Promise((r) => (s.listening ? r() : s.once('listening', r)))));
  return () => servers.forEach((s) => s.close());
}

const main = await startBackend('main', { TRUST_PROXY: '1', PUBLIC_ORIGIN: ORIGIN });
const stopProxy = await startProxy(proxyPort, main.base);

function cleanup() {
  stopProxy();
  for (const c of children) c.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (serveOnly) {
  console.log(`site over https: ${ORIGIN}/  (self-signed CA: ${CA})`);
  console.log(`backend (production, TRUST_PROXY=1): ${main.base}`);
  console.log(`sign-in codes: files in ${main.outbox}`);
  console.log(`e2e: node tools/site-e2e.mjs ${ORIGIN} --insecure --outbox ${main.outbox} [--browser firefox|webkit]`);
  console.log('Ctrl+C to stop');
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  await new Promise(() => {});
}

// ---------- проверки ----------
let failed = 0;
const notes = [];
const ok = (cond, what, detail = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? ` — ${detail}` : ''}`);
};
const note = (what) => {
  notes.push(what);
  console.log(`note ${what}`);
};

/** curl с проверкой сертификата по нашему CA; заголовки — Map (set-cookie — массив) */
const run = promisify(execFile);
async function curl(url, { method = 'GET', headers = {}, body, discard = false } = {}) {
  const a = ['-sS', '--cacert', CA, '-D', '-', '-X', method, url];
  for (const [k, v] of Object.entries(headers)) a.push('-H', `${k}: ${v}`);
  if (body !== undefined) a.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
  if (discard) a.push('-o', '/dev/null', '-w', '%{size_download}');
  const r = await run('curl', a, { encoding: 'utf8', timeout: 30000 });
  const [head, ...rest] = r.stdout.split('\r\n\r\n');
  const [statusLine, ...lines] = head.split('\r\n');
  const map = new Map();
  for (const l of lines) {
    const i = l.indexOf(':');
    const k = l.slice(0, i).toLowerCase();
    const v = l.slice(i + 1).trim();
    if (k === 'set-cookie') map.set(k, [...(map.get(k) ?? []), v]);
    else map.set(k, v);
  }
  const text = rest.join('\r\n\r\n');
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // не JSON
  }
  return { status: Number(statusLine.split(' ')[1]), headers: map, text, json };
}

const codeFor = (outbox, email) => {
  for (const f of fs.readdirSync(outbox).sort().reverse()) {
    const eml = fs.readFileSync(path.join(outbox, f), 'utf8');
    if (!eml.includes(`\r\nTo: ${email}\r\n`)) continue;
    const body = Buffer.from(eml.split('\r\n\r\n').slice(1).join('').replace(/\s/g, ''), 'base64').toString('utf8');
    return body.match(/\b(\d{6})\b/)[1];
  }
  throw new Error(`no mail for ${email}`);
};
const consent = { terms: true, privacy: true };

try {
  // 1. заголовки страниц и статики через https
  const home = await curl(`${ORIGIN}/`);
  ok(home.status === 200, 'landing over https (certificate checked by curl against the local CA)');
  ok(
    /max-age=\d+/.test(home.headers.get('strict-transport-security') ?? ''),
    'HSTS',
    home.headers.get('strict-transport-security'),
  );
  ok(/script-src 'self'/.test(home.headers.get('content-security-policy') ?? ''), 'CSP on pages');
  ok(
    home.headers.get('x-content-type-options') === 'nosniff' && home.headers.get('x-frame-options') === 'DENY',
    'nosniff, X-Frame-Options',
  );
  ok(
    home.headers.get('cache-control') === 'no-cache',
    'HTML: Cache-Control no-cache',
    home.headers.get('cache-control'),
  );
  // самый тяжёлый скрипт игры (Phaser)
  const scripts = [...new Set((await curl(`${ORIGIN}/play.html`)).text.match(/\/assets\/[^"']+\.js/g) ?? [])];
  const big = scripts.map((s) => [s, fs.statSync(path.join(STATIC, s)).size]).sort((a, b) => b[1] - a[1])[0][0];
  const js = await curl(`${ORIGIN}${big}`, { headers: { 'Accept-Encoding': 'gzip, br' }, discard: true });
  ok(/immutable/.test(js.headers.get('cache-control') ?? ''), 'hashed assets: Cache-Control immutable', big);
  if (!js.headers.get('content-encoding')) {
    const gz = zlib.gzipSync(fs.readFileSync(path.join(STATIC, big))).length;
    note(
      `no compression: ${big} goes out as ${Math.round(js.text / 1024)} KB even with Accept-Encoding gzip/br (gzip: ~${Math.round(gz / 1024)} KB) — enable gzip/brotli in the proxy`,
    );
  }
  const api = await curl(`${ORIGIN}/api/config`);
  ok(
    api.headers.get('cache-control') === 'no-store' &&
      /default-src 'none'/.test(api.headers.get('content-security-policy') ?? ''),
    'API: no-store, CSP default-src none',
  );
  const ogg = await curl(`${ORIGIN}/assets/music/main.ogg`, { headers: { Range: 'bytes=0-1023' }, discard: true });
  ok(ogg.headers.get('content-type') === 'audio/ogg', 'music: Content-Type audio/ogg');
  if (ogg.status !== 206)
    note(
      `no Range support: Range bytes=0-1023 on main.ogg → ${ogg.status}, ${ogg.text} bytes (fine for fetch+decodeAudioData; <audio> seeking in Safari needs 206)`,
    );
  const cond = await curl(`${ORIGIN}/assets/music/main.ogg`, {
    headers: { 'If-Modified-Since': ogg.headers.get('last-modified') },
    discard: true,
  });
  ok(cond.status === 304, 'If-Modified-Since → 304');
  if (!ogg.headers.get('etag')) note('no ETag (Last-Modified only) — fine for one server');

  // 2. Origin: свой https-адрес проходит, чужой и http — нет
  const post = (o, email) =>
    curl(`${ORIGIN}/api/auth/request`, { method: 'POST', headers: o ? { Origin: o } : {}, body: { email, consent } });
  ok((await post(ORIGIN, 'origin@example.com')).status === 200, `Origin ${ORIGIN} accepted`);
  for (const o of ['https://evil.example', `http://localhost:${proxyPort}`, null]) {
    const r = await post(o, 'origin2@example.com');
    ok(r.status === 403 && r.json?.error?.code === 'bad_origin', `Origin ${o ?? '(none)'} rejected`, String(r.status));
  }

  // 3. cookie сессии: Set-Cookie по https
  const code = codeFor(main.outbox, 'origin@example.com');
  const v = await curl(`${ORIGIN}/api/auth/verify`, {
    method: 'POST',
    headers: { Origin: ORIGIN },
    body: { email: 'origin@example.com', code },
  });
  const sc = (v.headers.get('set-cookie') ?? []).find((c) => c.startsWith('zl_session=')) ?? '';
  ok(
    v.status === 200 && /HttpOnly/.test(sc) && /SameSite=Lax/.test(sc) && /; Secure/.test(sc) && /Path=\//.test(sc),
    'Set-Cookie zl_session: HttpOnly; SameSite=Lax; Secure; Path=/',
    sc.replace(/=[^;]+/, '=…'),
  );

  // 4. сквозной вход в браузере через https
  const e2e = await run(
    process.execPath,
    [
      'tools/site-e2e.mjs',
      ORIGIN,
      `.studioigor/captures/https-e2e-${engine}`,
      '--insecure',
      '--outbox',
      main.outbox,
      '--browser',
      engine,
    ],
    { encoding: 'utf8', timeout: 120000 },
  )
    .then((r) => ({ status: 0, stdout: r.stdout, stderr: r.stderr }))
    .catch((e) => ({ status: 1, stdout: e.stdout ?? '', stderr: e.stderr ?? String(e) }));
  ok(
    e2e.status === 0,
    `tools/site-e2e.mjs over https (${engine})`,
    e2e.status === 0 ? '' : (e2e.stdout + e2e.stderr).trim().split('\n').slice(-4).join(' | '),
  );

  // 5. браузер: CSP без нарушений, ошибки консоли, музыка декодируется, http напрямую — без входа
  const browser = await playwright[engine].launch();
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const page = await ctx.newPage();
  const problems = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || /Content.Security.Policy|\[audio\]/i.test(m.text()))
      problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(`${ORIGIN}/login.html?lang=ru`);
  const email = `csp${Date.now()}@example.com`;
  await page.evaluate(
    async ([e, c]) => {
      await fetch('/api/auth/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: e, consent: c }),
      });
    },
    [email, consent],
  );
  const signed = await page.evaluate(
    async ([e, c]) => {
      const r = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: e, code: c }),
      });
      return r.status;
    },
    [email, codeFor(main.outbox, email)],
  );
  ok(signed === 200, 'sign-in from the page over https');
  const pages = [
    '/?lang=ru',
    '/?lang=en',
    '/login.html?lang=en',
    '/account.html?lang=ru',
    '/leaderboard.html?lang=ru',
    '/leaderboard.html?mode=city&lang=en',
    '/legal/terms.html?lang=ru',
    '/legal/privacy.html?lang=en',
    '/legal/cookies.html?lang=ru',
    '/nope',
    '/changelog.html?lang=ru',
    '/play.html?lang=ru',
    '/play.html?gym=city&seed=14&level=2&lang=ru',
  ];
  for (const p of pages) {
    problems.length = 0;
    await page.goto(`${ORIGIN}${p}`, { waitUntil: 'load' });
    if (p.includes('gym=')) await page.waitForFunction('window.__GAME__?.ready', null, { timeout: 30000 });
    await page.waitForTimeout(p.startsWith('/play') ? 2500 : 600);
    const csp = await page.evaluate(() => window.__csp);
    // у страницы 404 браузер сам пишет в консоль о статусе 404 — это ожидаемо
    if (p === '/nope') problems.splice(0, problems.length, ...problems.filter((x) => !/404/.test(x)));
    ok(
      csp.length === 0 && problems.length === 0,
      `CSP and console clean: ${p}`,
      [...csp, ...problems].slice(0, 3).join(' | '),
    );
  }
  // игра: первый жест разблокирует звук, музыка грузится и декодируется
  await page.mouse.click(700, 450);
  await page.waitForTimeout(1500);
  const audio = await page.evaluate(async () => {
    const buf = await (await fetch('/assets/music/main.ogg')).arrayBuffer();
    const bytes = buf.byteLength; // decodeAudioData забирает буфер себе
    const c = new AudioContext();
    try {
      const d = await c.decodeAudioData(buf);
      return { ok: true, seconds: Math.round(d.duration), bytes };
    } catch (e) {
      return { ok: false, error: String(e), bytes };
    } finally {
      void c.close();
    }
  });
  if (musicReal) ok(audio.ok, `music main.ogg decodes in ${engine}`, JSON.stringify(audio));
  else note(`music not checked: dist/assets/music/main.ogg is a Git LFS stub (pass --music path/to/real/main.ogg)`);
  ok(
    !problems.some((p) => /\[audio\]/.test(p)),
    'game audio: no [audio] warnings after the first click',
    problems.join(' | '),
  );
  await page.screenshot({ path: `.studioigor/captures/https-e2e-${engine}/city-https.png` });

  // http напрямую на сервер (мимо прокси): Origin не из PUBLIC_ORIGIN — входа нет, cookie нет
  const direct = await browser.newContext();
  const dp = await direct.newPage();
  await dp.goto(`${main.base}/login.html?lang=ru`);
  const dstatus = await dp.evaluate(async () => {
    const r = await fetch('/api/auth/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'direct@example.com', consent: { terms: true, privacy: true } }),
    });
    return r.status;
  });
  ok(
    dstatus === 403 && (await direct.cookies()).length === 0,
    'plain http straight to the backend: sign-in refused (bad_origin), no cookie',
    String(dstatus),
  );
  await browser.close();

  // 6. X-Forwarded-For: лимит 20 писем в час считает клиента, а не прокси; подделка заголовка не помогает
  let n = 0;
  let limited = null;
  for (; n < 25 && !limited; n++) {
    const r = await curl(`https://127.0.0.1:${proxyPort}/api/auth/request`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'X-Forwarded-For': `198.51.100.${n}` },
      body: { email: `ip${n}@example.com`, consent },
    });
    if (r.status === 429) limited = r;
  }
  ok(
    !!limited && n <= 21,
    'through the proxy: client 127.0.0.1 hits 20/hour despite a fake X-Forwarded-For each time',
    `429 on request ${n}`,
  );
  const v6 = await curl(`https://[::1]:${proxyPort}/api/auth/request`, {
    method: 'POST',
    headers: { Origin: ORIGIN },
    body: { email: 'v6@example.com', consent },
  });
  ok(
    v6.status === 200,
    'another client (::1) through the same proxy is not limited — the limit is per client, not per proxy',
  );
  const v6code = codeFor(main.outbox, 'v6@example.com');
  const v6login = await curl(`https://[::1]:${proxyPort}/api/auth/verify`, {
    method: 'POST',
    headers: { Origin: ORIGIN },
    body: { email: 'v6@example.com', code: v6code },
  });
  const cookie = (v6login.headers.get('set-cookie') ?? [''])[0].split(';')[0];
  const exp = await curl(`https://[::1]:${proxyPort}/api/me/export`, { headers: { Cookie: cookie } });
  ok(
    exp.json?.consents?.[0]?.ip === '::1',
    'consent log stores the client address (::1), not the proxy (127.0.0.1)',
    exp.json?.consents?.[0]?.ip,
  );

  // без TRUST_PROXY поддельный X-Forwarded-For ничего не меняет
  const plain = await startBackend('no-proxy', { PUBLIC_ORIGIN: 'http://127.0.0.1' });
  let m = 0;
  let blocked = false;
  for (; m < 25 && !blocked; m++) {
    const r = await fetch(`${plain.base}/api/auth/request`, {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1', 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${m}` },
      body: JSON.stringify({ email: `np${m}@example.com`, consent }),
    });
    blocked = r.status === 429;
  }
  ok(
    blocked && m === 21,
    'TRUST_PROXY=0: a fake X-Forwarded-For does not bypass the 20/hour IP limit',
    `429 on request ${m}`,
  );

  // с TRUST_PROXY=1 сервер верит заголовку от любого соединения: порт сервера должен быть закрыт снаружи
  const bypass = await fetch(`${main.base}/api/auth/request`, {
    method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.77' },
    body: JSON.stringify({ email: 'bypass@example.com', consent }),
  });
  if (bypass.status === 200)
    note(
      'TRUST_PROXY=1 trusts X-Forwarded-For from any peer: straight to the backend port, a fake header bypasses the IP limit — keep HOST=127.0.0.1 or firewall the port (server warns at start)',
    );
} catch (e) {
  failed++;
  console.log(`FAIL ${e.stack ?? e}`);
} finally {
  cleanup();
}
console.log(failed ? `\n${failed} check(s) failed` : `\nall https checks passed (${engine}); ${notes.length} note(s)`);
process.exit(failed ? 1 : 0);
