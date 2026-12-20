import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import tls from 'node:tls';
import type { Config, Lang } from './config.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  /** hint.code — только чтобы в разработке напечатать код в консоль; в письме он уже есть */
  send(mail: Mail, hint?: { code?: string }): Promise<void>;
}

const SUBJECT: Record<Lang, { withCode: (code: string) => string; plain: string }> = {
  ru: { withCode: (code) => `${code} — код для входа в Zombie Land`, plain: 'Код для входа в Zombie Land' },
  en: { withCode: (code) => `${code} is your Zombie Land sign-in code`, plain: 'Your Zombie Land sign-in code' },
};

const LOGIN: Record<Lang, (code: string, minutes: number, site: string) => Omit<Mail, 'subject'>> = {
  ru: (code, minutes, site) => ({
    to: '',
    text:
      `Ваш код для входа в Zombie Land: ${code}\n\n` +
      `Код действует ${minutes} минут и подходит один раз.\n` +
      `Если вы не запрашивали код, просто удалите это письмо: без кода войти в аккаунт нельзя.\n\n` +
      `Zombie Land — ${site}\n`,
  }),
  en: (code, minutes, site) => ({
    to: '',
    text:
      `Your Zombie Land sign-in code: ${code}\n\n` +
      `The code is valid for ${minutes} minutes and works once.\n` +
      `If you did not request it, just delete this email: nobody can sign in without the code.\n\n` +
      `Zombie Land — ${site}\n`,
  }),
};

/** codeInSubject: код и в теме — удобно, но виден в уведомлении на заблокированном экране (MAIL_CODE_IN_SUBJECT) */
export function loginMail(
  lang: Lang,
  to: string,
  code: string,
  ttlMs: number,
  site: string,
  codeInSubject = true,
): Mail {
  const subject = codeInSubject ? SUBJECT[lang].withCode(code) : SUBJECT[lang].plain;
  return { ...LOGIN[lang](code, Math.round(ttlMs / 60_000), site), subject, to };
}

export function createMailer(config: Config, log: (line: string) => void = console.log): Mailer {
  addressOf(config.mail.from); // неверный MAIL_FROM — ошибка при старте, а не на первом письме
  return config.mail.mode === 'smtp' ? smtpMailer(config) : outboxMailer(config, log);
}

/**
 * Письмо никуда не уходит: ложится файлом .eml в каталог (открывается почтовой программой).
 * В разработке код печатается в консоль — без адреса получателя.
 */
function outboxMailer(config: Config, log: (line: string) => void): Mailer {
  const dir = config.mail.outboxDir;
  return {
    async send(mail, hint) {
      await fs.promises.mkdir(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = path.join(dir, `${stamp}-${randomBytes(3).toString('hex')}.eml`);
      await fs.promises.writeFile(file, mimeMessage(config.mail.from, mail), { mode: 0o600 });
      if (!config.production && hint?.code) log(`[mail] outbox: код входа ${hint.code} (${path.basename(file)})`);
    },
  };
}

/**
 * Минимальный клиент SMTP без зависимостей: TLS сразу (465) или STARTTLS (587), AUTH PLAIN/LOGIN,
 * одно письмо за соединение. Сертификат сервера проверяется всегда (имя и цепочка до доверенного CA).
 * Проверен на локальных серверах в тестах (TLS и STARTTLS с самоподписанным CA) —
 * перед публикацией отправьте письмо себе через настоящего провайдера (см. README).
 */
function smtpMailer(config: Config): Mailer {
  const { host, port, secure, user, pass, caFile, timeoutMs } = config.mail.smtp;
  if (!host) throw new Error('MAIL_MODE=smtp requires SMTP_HOST');
  const fromAddr = addressOf(config.mail.from);
  const heloName = new URL(config.origins[0] ?? 'http://localhost').hostname;
  const tlsOptions: tls.ConnectionOptions = {
    host,
    // SNI — только имя; для IP имя в сертификате сверяется с самим адресом
    ...(net.isIP(host) ? {} : { servername: host }),
    // свой CA добавляется к системным, а не заменяет их и не отключает проверку
    ...(caFile ? { ca: [...tls.rootCertificates, fs.readFileSync(caFile, 'utf8')] } : {}),
  };

  async function talk(mail: Mail, opened: net.Socket[]): Promise<net.Socket> {
    let socket: net.Socket = secure === 'tls' ? tls.connect({ ...tlsOptions, port }) : net.connect({ host, port });
    opened.push(socket);
    let reader = replyReader(socket);
    const cmd = (line: string, code: number) => {
      socket.write(line + '\r\n');
      return reader.expect(code);
    };
    await reader.expect(220);
    let ehlo = await cmd(`EHLO ${heloName}`, 250);
    if (secure === 'starttls') {
      if (!/^250[ -]STARTTLS/im.test(ehlo)) throw new Error('SMTP server does not offer STARTTLS');
      await cmd('STARTTLS', 220);
      // всё, что пришло открытым текстом после ответа на STARTTLS, отбрасывается вместе со старым читателем
      reader.detach();
      const plain = socket;
      plain.on('error', () => {}); // ошибки соединения теперь приходят через TLS-сокет
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const s = tls.connect({ ...tlsOptions, socket: plain }, () => resolve(s));
        opened.push(s);
        s.once('error', reject);
        s.once('close', () => reject(new Error('SMTP connection closed during TLS handshake')));
      });
      reader = replyReader(socket);
      ehlo = await cmd(`EHLO ${heloName}`, 250);
    }
    if (user) {
      // пароль — только по шифрованному каналу (SMTP_SECURE=none разрешён лишь для localhost)
      if (secure !== 'none' && !(socket instanceof tls.TLSSocket && socket.encrypted)) {
        throw new Error('SMTP: refusing to send the password over an unencrypted connection');
      }
      if (/^250[ -]AUTH[ =].*\bPLAIN\b/im.test(ehlo)) {
        await cmd(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`, 235);
      } else if (/^250[ -]AUTH[ =].*\bLOGIN\b/im.test(ehlo)) {
        await cmd('AUTH LOGIN', 334);
        await cmd(Buffer.from(user).toString('base64'), 334);
        await cmd(Buffer.from(pass).toString('base64'), 235);
      } else {
        throw new Error('SMTP server offers neither AUTH PLAIN nor AUTH LOGIN');
      }
    }
    await cmd(`MAIL FROM:<${fromAddr}>`, 250);
    await cmd(`RCPT TO:<${mail.to}>`, 250);
    await cmd('DATA', 354);
    await cmd(dotStuff(mimeMessage(config.mail.from, mail)) + '\r\n.', 250);
    return socket;
  }

  return {
    async send(mail) {
      const opened: net.Socket[] = [];
      let timer: NodeJS.Timeout | undefined;
      // предел на всё письмо: зависший сервер не держит запрос игрока дольше timeoutMs
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('SMTP timeout')), timeoutMs);
      });
      try {
        const socket = await Promise.race([talk(mail, opened), deadline]);
        clearTimeout(timer);
        // письмо уже принято: ответа на QUIT ждём недолго, его отсутствие — не ошибка
        socket.write('QUIT\r\n');
        await Promise.race([once(socket, 'data'), once(socket, 'close'), sleep(1000, null, { ref: false })]).catch(
          () => {},
        );
      } finally {
        clearTimeout(timer);
        for (const s of opened) s.destroy();
      }
    },
  };
}

/** Точка в начале строки удваивается (RFC 5321 4.5.2), иначе одинокая «.» оборвёт письмо */
export function dotStuff(message: string): string {
  return message.replace(/^\./gm, '..');
}

/** Читает ответы SMTP по одному, в том числе многострочные «250-…» */
function replyReader(socket: net.Socket) {
  let buf = '';
  let waiting: { resolve: (s: string) => void; reject: (e: Error) => void } | null = null;
  let failed: Error | null = null;
  const pump = () => {
    if (!waiting) return;
    if (failed) {
      const w = waiting;
      waiting = null;
      w.reject(failed);
      return;
    }
    const lines = buf.split('\r\n');
    const last = lines.findIndex((l) => /^\d{3}( |$)/.test(l));
    if (last === -1 || last === lines.length - 1) return; // финальной строки ещё нет или она не дочитана
    const reply = lines.slice(0, last + 1).join('\n');
    buf = lines.slice(last + 1).join('\r\n');
    const w = waiting;
    waiting = null;
    w.resolve(reply);
  };
  const onData = (d: Buffer) => {
    buf += d.toString('utf8');
    pump();
  };
  const onError = (e: Error) => {
    failed = e;
    pump();
  };
  const onClose = () => {
    failed ??= new Error('SMTP connection closed');
    pump();
  };
  socket.on('data', onData);
  socket.on('error', onError);
  socket.on('close', onClose);
  return {
    async expect(code: number): Promise<string> {
      const reply = await new Promise<string>((resolve, reject) => {
        waiting = { resolve, reject };
        pump();
      });
      // текст ответа может содержать адрес — в ошибку попадает только код ответа
      if (!reply.startsWith(String(code))) throw new Error(`SMTP: expected ${code}, got ${reply.slice(0, 3)}`);
      return reply;
    },
    detach() {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    },
  };
}

/** Письмо в формате RFC 5322: text/plain в UTF-8, тело в base64 */
export function mimeMessage(from: string, mail: Mail): string {
  const fromAddr = addressOf(from);
  const display = from.includes('<') ? from.slice(0, from.indexOf('<')).trim().replace(/^"|"$/g, '') : '';
  const body = Buffer.from(mail.text.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64');
  return [
    `From: ${display ? `${encodeWord(display)} <${fromAddr}>` : fromAddr}`,
    `To: ${mail.to}`,
    `Subject: ${encodeWord(mail.subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomBytes(16).toString('hex')}@${fromAddr.split('@')[1]}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-generated',
    '',
    ...(body.match(/.{1,76}/g) ?? []),
  ].join('\r\n');
}

/**
 * Заголовок не из ASCII — словами RFC 2047 по 39 байт, не разрывая символ: слово выходит ≤ 64 знаков,
 * и строка «Subject: слово» укладывается в 76 знаков (RFC 2047 §2)
 */
function encodeWord(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const out: string[] = [];
  let chunk = '';
  for (const ch of s) {
    if (Buffer.byteLength(chunk + ch) > 39) {
      out.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  out.push(chunk);
  return out.map((c) => `=?UTF-8?B?${Buffer.from(c).toString('base64')}?=`).join('\r\n ');
}

function addressOf(from: string): string {
  const m = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from) ?? /^\s*([^<>\s]+@[^<>\s]+)\s*$/.exec(from);
  if (!m) throw new Error('MAIL_FROM must look like "Name <address@domain>"');
  return m[1];
}
