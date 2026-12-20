import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import tls from 'node:tls';
import { loadConfig } from '../../server/config.ts';
import { createMailer, dotStuff, loginMail } from '../../server/mail.ts';
import { Client, codeOf, CONSENT, parseEml, SEC, startServer } from './helpers.ts';

// ---------- сертификаты: свой CA и два сертификата сервера, на лету через openssl ----------

interface Certs {
  dir: string;
  ca: string;
  /** localhost и 127.0.0.1 */
  good: { key: string; cert: string };
  /** только mail.test — для 127.0.0.1 имя не совпадает */
  wrongName: { key: string; cert: string };
}

let certs: Certs | null = null;
let noOpenssl = '';

before(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-smtp-'));
  const run = (args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  const ec = ['-sha256', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-pkeyopt', 'ec_param_enc:named_curve', '-nodes'];
  const leaf = (name: string, san: string) => {
    run(['req', ...ec, '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`]);
    fs.writeFileSync(path.join(dir, `${name}.ext`), `subjectAltName=${san}\n`);
    run(['x509', '-sha256', '-req', '-in', `${name}.csr`, '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial',
      '-out', `${name}.pem`, '-days', '2', '-extfile', `${name}.ext`]); // prettier-ignore
    return {
      key: fs.readFileSync(path.join(dir, `${name}.key`), 'utf8'),
      cert: fs.readFileSync(path.join(dir, `${name}.pem`), 'utf8'),
    };
  };
  try {
    run(['req', '-x509', ...ec, '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Zombie Land test CA',
      '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign']); // prettier-ignore
    certs = {
      dir,
      ca: path.join(dir, 'ca.pem'),
      good: leaf('localhost', 'DNS:localhost,IP:127.0.0.1'),
      wrongName: leaf('mailtest', 'DNS:mail.test'),
    };
  } catch (e) {
    noOpenssl = `TLS tests skipped: openssl could not make a test certificate (${(e as Error).message.split('\n')[0]})`;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
after(() => certs && fs.rmSync(certs.dir, { recursive: true, force: true }));

// ---------- поддельный SMTP-сервер на 127.0.0.1 ----------

interface FakeOpts {
  /** что говорит сервер: TLS с первого байта (465), открытый текст с STARTTLS (587) или без него */
  mode: 'implicit' | 'starttls' | 'plain';
  /** механизмы в строке AUTH; '' — сервер не предлагает AUTH */
  auth: string;
  /** сертификат сервера; по умолчанию — localhost/127.0.0.1 от тестового CA */
  cert?: { key: string; cert: string };
  greeting: string;
  /** ответ на команду; null — промолчать (зависший сервер) */
  reply: Partial<Record<'STARTTLS' | 'AUTH' | 'MAIL' | 'RCPT' | 'DOT' | 'QUIT', string | null>>;
  /** принять соединение и не сказать ни слова */
  silent: boolean;
}

interface Line {
  line: string;
  secure: boolean;
}

async function fakeSmtp(init: Partial<FakeOpts> = {}) {
  const opts: FakeOpts = {
    mode: 'implicit',
    auth: 'PLAIN LOGIN',
    greeting: '220 fake.test ESMTP',
    reply: {},
    silent: false,
    ...init,
  };
  const lines: Line[] = [];
  const messages: string[] = [];
  /** сырые строки DATA, как пришли по проводу (с удвоенными точками) */
  const wire: string[][] = [];
  const credentials: { user: string; pass: string; secure: boolean }[] = [];
  const context = () => {
    const c = opts.cert ?? certs?.good;
    if (!c) throw new Error('no certificate');
    return tls.createSecureContext(c);
  };

  const session = (first: net.Socket) => {
    let sock = first;
    let secure = first instanceof tls.TLSSocket;
    let buf = '';
    let data: { lines: string[]; raw: string[] } | null = null;
    let login: { step: 'user' | 'pass'; user: string } | null = null;
    const send = (s: string | null | undefined, fallback: string) => {
      const text = s === undefined ? fallback : s;
      if (text !== null) sock.write(text + '\r\n');
    };
    const onData = (chunk: Buffer) => {
      buf += chunk.toString('latin1');
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = Buffer.from(buf.slice(0, i), 'latin1').toString('utf8');
        buf = buf.slice(i + 2);
        if (data) {
          if (line === '.') {
            messages.push(data.lines.join('\r\n'));
            wire.push(data.raw);
            data = null;
            send(opts.reply.DOT, '250 queued');
          } else {
            data.raw.push(line);
            data.lines.push(line.startsWith('.') ? line.slice(1) : line);
          }
          continue;
        }
        lines.push({ line, secure });
        if (login) {
          if (login.step === 'user') {
            login = { step: 'pass', user: Buffer.from(line, 'base64').toString() };
            send('334 UGFzc3dvcmQ6', '');
          } else {
            credentials.push({ user: login.user, pass: Buffer.from(line, 'base64').toString(), secure });
            login = null;
            send(opts.reply.AUTH, '235 ok');
          }
          continue;
        }
        const verb = line.split(' ')[0].toUpperCase();
        if (verb === 'EHLO') {
          const caps = [
            'fake.test greets you',
            ...(opts.mode === 'starttls' && !secure ? ['STARTTLS'] : []),
            ...(opts.auth ? [`AUTH ${opts.auth}`] : []),
            'SIZE 10485760',
            '8BITMIME',
          ];
          sock.write(caps.map((c, k) => `250${k === caps.length - 1 ? ' ' : '-'}${c}\r\n`).join(''));
        } else if (verb === 'STARTTLS') {
          send(opts.reply.STARTTLS, '220 go ahead');
          if (opts.reply.STARTTLS !== undefined) continue;
          sock.off('data', onData);
          const upgraded = new tls.TLSSocket(sock, { isServer: true, secureContext: context() });
          upgraded.on('error', () => {});
          upgraded.on('data', onData);
          sock = upgraded;
          secure = true;
          buf = '';
        } else if (line.startsWith('AUTH PLAIN ')) {
          const [, user, pass] = Buffer.from(line.slice(11), 'base64').toString().split('\0');
          credentials.push({ user, pass, secure });
          send(opts.reply.AUTH, '235 ok');
        } else if (line === 'AUTH LOGIN') {
          login = { step: 'user', user: '' };
          sock.write('334 VXNlcm5hbWU6\r\n');
        } else if (verb === 'MAIL') send(opts.reply.MAIL, '250 ok');
        else if (verb === 'RCPT') send(opts.reply.RCPT, '250 ok');
        else if (verb === 'DATA') {
          data = { lines: [], raw: [] };
          sock.write('354 go on\r\n');
        } else if (verb === 'QUIT') {
          if (opts.reply.QUIT === null) continue;
          sock.end('221 bye\r\n');
        } else sock.write('502 unknown\r\n');
      }
    };
    sock.on('data', onData);
    sock.on('error', () => {});
    if (!opts.silent) sock.write(opts.greeting + '\r\n');
  };

  const sockets = new Set<net.Socket>();
  const server = net.createServer((raw) => {
    sockets.add(raw);
    raw.on('error', () => {});
    if (opts.silent) return; // ни приветствия, ни TLS
    if (opts.mode === 'implicit') {
      const s = new tls.TLSSocket(raw, { isServer: true, secureContext: context() });
      s.on('error', () => {});
      s.once('secure', () => session(s));
    } else {
      session(raw);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    opts,
    lines,
    messages,
    wire,
    credentials,
    commands: () => lines.map((l) => l.line),
    close: () => {
      for (const s of sockets) s.destroy();
      return new Promise((r) => server.close(r));
    },
  };
}

type Fake = Awaited<ReturnType<typeof fakeSmtp>>;

function smtpEnv(smtp: Fake, env: Record<string, string> = {}): Record<string, string> {
  return {
    MAIL_MODE: 'smtp',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: smtp.opts.mode === 'implicit' ? 'tls' : 'starttls',
    SMTP_USER: 'mailer@game.test',
    SMTP_PASS: 'p4ss-Пароль',
    SMTP_CA_FILE: certs?.ca ?? '',
    SMTP_TIMEOUT_MS: '2000',
    MAIL_FROM: 'Зомби Лэнд — служба входа <no-reply@game.test>',
    PUBLIC_ORIGIN: 'https://game.test',
    ...env,
  };
}

const mailerFor = (smtp: Fake, env: Record<string, string> = {}) => createMailer(loadConfig(smtpEnv(smtp, env)));

/** Пароль ни разу не прошёл открытым текстом: ни AUTH, ни его base64 вне TLS */
function assertNoPlaintextSecrets(smtp: Fake) {
  const secrets = [
    Buffer.from('\0mailer@game.test\0p4ss-Пароль').toString('base64'),
    Buffer.from('p4ss-Пароль').toString('base64'),
  ];
  for (const { line, secure } of smtp.lines) {
    if (secure) continue;
    assert.ok(!/^AUTH/i.test(line), `AUTH sent in plaintext: ${line}`);
    assert.ok(!secrets.some((s) => line.includes(s)), 'password sent in plaintext');
  }
  assert.ok(smtp.credentials.every((c) => c.secure));
}

// ---------- протокол ----------

for (const [mode, auth, expectMech] of [
  ['implicit', 'PLAIN LOGIN', 'PLAIN'],
  ['implicit', 'LOGIN', 'LOGIN'],
  ['starttls', 'PLAIN', 'PLAIN'],
  ['starttls', 'LOGIN', 'LOGIN'],
] as const) {
  test(`SMTP over ${mode} TLS with AUTH ${expectMech}: Cyrillic subject, sender and domain, long body`, async (t) => {
    if (!certs) return t.skip(noOpenssl);
    const smtp = await fakeSmtp({ mode, auth });
    t.after(() => smtp.close());
    const mail = loginMail('ru', 'igrok@xn--80a1acny.xn--p1ai', '042517', 600_000, 'https://game.test');
    mail.text += 'Длинная строка, чтобы тело в base64 заняло много строк. '.repeat(20);
    await mailerFor(smtp).send(mail);

    assert.deepEqual(smtp.credentials, [{ user: 'mailer@game.test', pass: 'p4ss-Пароль', secure: true }]);
    assertNoPlaintextSecrets(smtp);
    const b64 = (c: string) => /^[A-Za-z0-9+/=]{8,}$/.test(c) && /[a-z0-9=]/.test(c); // не «STARTTLS»
    const cmds = smtp.commands().map((c) => (b64(c) ? '…' : c.replace(/^(AUTH PLAIN) .+/, '$1 …')));
    assert.deepEqual(cmds, [
      'EHLO game.test',
      ...(mode === 'starttls' ? ['STARTTLS', 'EHLO game.test'] : []),
      ...(expectMech === 'PLAIN' ? ['AUTH PLAIN …'] : ['AUTH LOGIN', '…', '…']),
      'MAIL FROM:<no-reply@game.test>',
      'RCPT TO:<igrok@xn--80a1acny.xn--p1ai>',
      'DATA',
      'QUIT',
    ]);
    // всё, кроме приветствия и первого EHLO в режиме STARTTLS, шло по TLS
    assert.ok(smtp.lines.slice(mode === 'starttls' ? 2 : 0).every((l) => l.secure));

    assert.equal(smtp.messages.length, 1);
    const raw = smtp.messages[0];
    const got = parseEml(raw);
    assert.equal(got.to, 'igrok@xn--80a1acny.xn--p1ai');
    assert.equal(got.subject, '042517 — код для входа в Zombie Land');
    assert.equal(got.text, mail.text.replace(/\r?\n/g, '\r\n'));
    assert.match(raw, /^From: =\?UTF-8\?B\?[^?]+\?=(\r\n =\?UTF-8\?B\?[^?]+\?=)* <no-reply@game\.test>/m);
    // письмо — 7-битный ASCII, строки не длиннее 78 знаков, тело — много строк base64
    assert.match(raw, /^[\x20-\x7e\r\n]*$/);
    assert.ok(raw.split('\r\n').every((l) => l.length <= 78));
    assert.ok(raw.split('\r\n\r\n')[1].split('\r\n').length > 10);
  });
}

test('dot-stuffing: a line starting with "." is doubled, a lone "." cannot end the message early', () => {
  assert.equal(dotStuff('a\r\n.\r\n..b\r\n.c\r\nd.'), 'a\r\n..\r\n...b\r\n..c\r\nd.');
  assert.equal(dotStuff('.first'), '..first');
});

test('the mail is not lost when the server stays silent after QUIT', async (t) => {
  if (!certs) return t.skip(noOpenssl);
  const smtp = await fakeSmtp({ reply: { QUIT: null } });
  t.after(() => smtp.close());
  const started = Date.now();
  await mailerFor(smtp, { SMTP_TIMEOUT_MS: '5000' }).send(loginMail('en', 'a@example.com', '111111', 600_000, ''));
  assert.equal(smtp.messages.length, 1);
  assert.ok(Date.now() - started < 3000, 'does not wait for the deadline');
});

// ---------- шифрование и сертификат ----------

test('STARTTLS required but not offered (or refused): the password is never sent', async (t) => {
  for (const init of [
    { mode: 'plain' as const },
    { mode: 'starttls' as const, reply: { STARTTLS: '454 TLS not available' } },
  ]) {
    const smtp = await fakeSmtp(init);
    t.after(() => smtp.close());
    await assert.rejects(
      mailerFor(smtp, { SMTP_SECURE: 'starttls' }).send(loginMail('en', 'a@example.com', '111111', 600_000, '')),
    );
    assert.deepEqual(smtp.credentials, []);
    assertNoPlaintextSecrets(smtp);
    assert.ok(!smtp.commands().some((c) => /^(AUTH|MAIL|RCPT|DATA)/.test(c)), smtp.commands().join(' | '));
  }
});

test('implicit TLS configured, plaintext server answers: handshake fails, nothing is sent', async (t) => {
  const smtp = await fakeSmtp({ mode: 'plain' });
  t.after(() => smtp.close());
  await assert.rejects(mailerFor(smtp, { SMTP_SECURE: 'tls' }).send(loginMail('en', 'a@example.com', '1', 1, '')));
  assert.deepEqual(smtp.credentials, []);
  assert.ok(!smtp.commands().some((c) => c.startsWith('EHLO')));
});

test('certificate is verified: unknown CA and wrong name are refused, own CA is trusted only when given', async (t) => {
  if (!certs) return t.skip(noOpenssl);
  const mail = () => loginMail('en', 'a@example.com', '111111', 600_000, '');
  for (const mode of ['implicit', 'starttls'] as const) {
    const smtp = await fakeSmtp({ mode });
    t.after(() => smtp.close());
    // по умолчанию — системные CA: самоподписанный тестовый CA не принимается
    await assert.rejects(mailerFor(smtp, { SMTP_CA_FILE: '' }).send(mail()), (e: NodeJS.ErrnoException) => {
      assert.match(String(e.code), /SELF_SIGNED|UNABLE_TO_(GET_ISSUER|VERIFY)/);
      return true;
    });
    assert.deepEqual(smtp.credentials, [], `${mode}: no AUTH to an untrusted server`);
    // тот же сервер под именем localhost с доверенным CA — письмо уходит
    await mailerFor(smtp, { SMTP_HOST: 'localhost' }).send(mail());
    assert.equal(smtp.messages.length, 1);

    const wrong = await fakeSmtp({ mode, cert: certs.wrongName });
    t.after(() => wrong.close());
    await assert.rejects(mailerFor(wrong).send(mail()), (e: NodeJS.ErrnoException) => {
      assert.equal(e.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
      return true;
    });
    assert.deepEqual(wrong.credentials, []);
  }
});

test('a hung server is cut off by SMTP_TIMEOUT_MS: no greeting, no TLS handshake, no reply to DATA', async (t) => {
  if (!certs) return t.skip(noOpenssl);
  for (const [init, secure] of [
    [{ mode: 'starttls', silent: true }, 'starttls'],
    [{ mode: 'implicit', silent: true }, 'tls'],
    [{ mode: 'starttls', reply: { DOT: null } }, 'starttls'],
  ] as const) {
    const smtp = await fakeSmtp(init);
    t.after(() => smtp.close());
    const started = Date.now();
    await assert.rejects(
      mailerFor(smtp, { SMTP_SECURE: secure, SMTP_TIMEOUT_MS: '300' }).send(loginMail('en', 'a@b.co', '1', 1, '')),
      /SMTP timeout/,
    );
    const took = Date.now() - started;
    assert.ok(took >= 250 && took < 2000, `took ${took} ms`);
  }
});

// ---------- настройки ----------

test('config: SMTP_SECURE=none only to localhost, MAIL_CODE_IN_SUBJECT is 0 or 1', () => {
  const base = { MAIL_MODE: 'smtp', SMTP_SECURE: 'none' };
  assert.throws(() => loadConfig({ ...base, SMTP_HOST: 'smtp.example.com' }), /only for a test server on localhost/);
  for (const host of ['localhost', '127.0.0.1', '::1'])
    assert.equal(loadConfig({ ...base, SMTP_HOST: host }).mail.smtp.secure, 'none');
  assert.equal(loadConfig({}).mail.codeInSubject, true);
  assert.equal(loadConfig({ MAIL_CODE_IN_SUBJECT: '0' }).mail.codeInSubject, false);
  assert.throws(() => loadConfig({ MAIL_CODE_IN_SUBJECT: 'no' }), /MAIL_CODE_IN_SUBJECT/);
  assert.equal(loadConfig({}).mail.smtp.timeoutMs, 15_000);
});

test('MAIL_CODE_IN_SUBJECT=0 keeps the code out of the subject (lock-screen notifications), the body still has it', async (t) => {
  const on = await startServer();
  const off = await startServer({ MAIL_CODE_IN_SUBJECT: '0', REGION: 'ru' });
  t.after(() => Promise.all([on.close(), off.close()]));
  await new Client(on.base).req('POST', '/api/auth/request', { email: 'a@example.com', consent: CONSENT });
  await new Client(off.base).req('POST', '/api/auth/request', {
    email: 'b@example.com',
    consent: { ...CONSENT, pd: true },
  });
  const withCode = on.takeMail()[0];
  const without = off.takeMail()[0];
  assert.equal(withCode.subject, `${codeOf(withCode)} is your Zombie Land sign-in code`);
  assert.equal(without.subject, 'Код для входа в Zombie Land');
  assert.doesNotMatch(without.subject, /\d/);
  assert.match(without.text, /код для входа в Zombie Land: \d{6}/);
});

// ---------- отказ почты через API ----------

test('mail failures (421, 535, 550, timeout) give 503 mail_unavailable; the failed code is void, the delivered one still works', async (t) => {
  if (!certs) return t.skip(noOpenssl);
  const smtp = await fakeSmtp({ mode: 'starttls' });
  const srv = await startServer(smtpEnv(smtp, { SMTP_TIMEOUT_MS: '300', PUBLIC_ORIGIN: 'http://game.test' }));
  t.after(() => Promise.all([srv.close(), smtp.close()]));
  const c = new Client(srv.base);
  const email = 'gone@example.com';
  const ask = () => c.req('POST', '/api/auth/request', { email, consent: CONSENT });
  const live = () => srv.db.get<{ n: number }>('SELECT count(*) AS n FROM auth_codes WHERE code_hash IS NOT NULL')?.n;

  assert.equal((await ask()).status, 200);
  const delivered = codeOf(parseEml(smtp.messages[0]));

  for (const fail of [
    { greeting: '421 too busy, come back later' },
    { reply: { AUTH: '535 5.7.8 bad credentials' } },
    { reply: { RCPT: '550 5.1.1 no such user gone@example.com' } },
    { reply: { MAIL: null } },
  ]) {
    srv.advance(61 * SEC);
    Object.assign(smtp.opts, { greeting: '220 fake.test ESMTP', reply: {} }, fail);
    const r = await ask();
    assert.equal(r.status, 503, JSON.stringify(fail));
    assert.equal(r.json.error.code, 'mail_unavailable');
    assert.equal(live(), 1, 'only the delivered code is live');
  }
  assert.equal(smtp.messages.length, 1);
  for (const line of srv.logs.filter((l) => l.startsWith('[mail]'))) {
    assert.ok(
      !/gone@|no such user|bad credentials|too busy/.test(line),
      `server reply text leaked to the log: ${line}`,
    );
  }
  assert.ok(srv.logs.some((l) => l === '[mail] send failed: SMTP timeout'));

  // неудачные попытки тратят лимит: 1 письмо + 4 сбоя = 5 за час
  srv.advance(61 * SEC);
  Object.assign(smtp.opts, { reply: {} });
  const limited = await ask();
  assert.equal(limited.status, 429);
  assert.equal(limited.json.error.code, 'rate_limited');

  // а код из пришедшего письма по-прежнему подходит
  const v = await c.req('POST', '/api/auth/verify', { email, code: delivered });
  assert.equal(v.status, 200, v.text);
  assert.equal(live(), 0);
});

test('a refused email over plaintext localhost SMTP (SMTP_SECURE=none) also gives 503', async (t) => {
  const smtp = await fakeSmtp({ mode: 'plain', reply: { RCPT: '550 no such user here' } });
  const srv = await startServer({
    MAIL_MODE: 'smtp',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: 'none',
  });
  t.after(() => Promise.all([srv.close(), smtp.close()]));
  const r = await new Client(srv.base).req('POST', '/api/auth/request', {
    email: 'gone@example.com',
    consent: CONSENT,
  });
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'mail_unavailable');
  assert.equal(srv.db.get<{ n: number }>('SELECT count(*) AS n FROM auth_codes WHERE code_hash IS NOT NULL')?.n, 0);
});
