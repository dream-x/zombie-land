import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { AUTHOR_EMAIL } from '../src/core/contact.ts';
import type { Config } from './config.ts';
import { ApiError, isPlainObject, readBody } from './http.ts';
import { parseEmail } from './validate.ts';

type Inbox = NonNullable<Config['inbound']>;
const unauthorized = () => new ApiError(401, 'invalid_signature', 'Invalid webhook signature');
const unavailable = () => new ApiError(503, 'mail_unavailable', 'Retry later');

function mailbox(raw: unknown): string | null {
  if (typeof raw !== 'string' || /[\r\n]/.test(raw)) return null;
  try {
    return parseEmail(raw.match(/<([^<>]+)>\s*$/)?.[1] ?? raw);
  } catch {
    return null;
  }
}

function addressedToUs(msg: Record<string, unknown>): boolean {
  return [msg.to, msg.cc, msg.bcc].some((list) => Array.isArray(list) && list.some((v) => mailbox(v) === AUTHOR_EMAIL));
}

/** Svix подписывает исходные байты, включая пробелы. JSON разбирается после проверки. */
function verify(req: IncomingMessage, raw: Buffer, secret: string, now: number): void {
  const id = req.headers['svix-id'];
  const stamp = req.headers['svix-timestamp'];
  const signatures = req.headers['svix-signature'];
  if (
    typeof id !== 'string' ||
    !id ||
    typeof stamp !== 'string' ||
    !/^\d+$/.test(stamp) ||
    Math.abs(now / 1000 - Number(stamp)) > 300 ||
    typeof signatures !== 'string'
  )
    throw unauthorized();
  const expected = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
    .update(id + '.' + stamp + '.')
    .update(raw)
    .digest();
  const valid = signatures.split(' ').some((part) => {
    if (!part.startsWith('v1,')) return false;
    const candidate = Buffer.from(part.slice(3), 'base64');
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
  if (!valid) throw unauthorized();
}

export async function receiveMail(req: IncomingMessage, config: Inbox, now: number, request: typeof fetch = fetch) {
  const raw = await readBody(req, 16 * 1024);
  verify(req, raw, config.secret, now);
  let event: unknown;
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new ApiError(400, 'invalid_json', 'Invalid webhook payload');
  }
  if (!isPlainObject(event) || event.type !== 'email.received' || !isPlainObject(event.data)) return;
  const id = event.data.email_id;
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || !addressedToUs(event.data)) return;
  const headers = { Authorization: 'Bearer ' + config.apiKey };
  try {
    const signal = AbortSignal.timeout(12_000);
    const res = await request('https://api.resend.com/emails/receiving/' + id + '?html_format=cid', {
      headers,
      signal,
      redirect: 'error',
    });
    if (!res.ok) throw unavailable();
    const mail: unknown = await res.json();
    if (!isPlainObject(mail) || mail.id !== id) throw unavailable();
    if (!addressedToUs(mail)) return;
    const h = isPlainObject(mail.headers) ? mail.headers : {};
    if (h['x-zl-forwarded'] || (h['auto-submitted'] && h['auto-submitted'] !== 'no')) return;
    const from = mailbox(mail.from);
    if (!from || from === AUTHOR_EMAIL) return;
    const reply = (Array.isArray(mail.reply_to) && mailbox(mail.reply_to[0])) || from;
    const subject = String(mail.subject || '(без темы)')
      .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
      .slice(0, 170);
    // В Gmail уходит безопасная текстовая копия. Оригинал с файлами остаётся в Resend.
    const plain =
      typeof mail.text === 'string' && mail.text.trim()
        ? mail.text
        : String(mail.html ?? '')
            .slice(0, 120000)
            .replace(/<[^>]{0,2048}>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    const files = Array.isArray(mail.attachments) ? mail.attachments.length : 0;
    const message = {
      from: 'Zombie Land <' + AUTHOR_EMAIL + '>',
      to: [config.to],
      reply_to: reply,
      subject: '[Zombie Land] ' + subject,
      text: [
        'От: ' + from,
        'Ответить: ' + reply,
        '',
        plain.slice(0, 60000),
        plain.length > 60000 ? '[Текст сокращён]' : '',
        files ? 'Вложений в исходном письме: ' + files : '',
        'Оригинал в Resend: https://resend.com/emails/receiving/' + id,
      ].join('\n'),
      headers: { 'X-ZL-Forwarded': '1', 'Auto-Submitted': 'auto-generated' },
    };
    const sent = await request('https://api.resend.com/emails', {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': 'author/' + id },
      body: JSON.stringify(message),
    });
    if (!sent.ok) throw unavailable();
  } catch {
    // Не логируем тело письма, адреса, заголовки и ответы провайдера.
    throw unavailable();
  }
}
