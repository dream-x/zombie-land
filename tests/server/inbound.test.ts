import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { test } from 'node:test';
import { AUTHOR_EMAIL } from '../../src/core/contact.ts';
import { receiveMail } from '../../server/inbound.ts';
import { Client, startServer, T0 } from './helpers.ts';

const id = '53685fb4-02ac-450d-90fc-57fc91a4181b';
const key = randomBytes(32);
const secret = 'whsec_' + key.toString('base64');
const config = { to: 'author@example.org', secret, apiKey: 'test' };
const event = (to: string) => JSON.stringify({ type: 'email.received', data: { email_id: id, to: [to] } }, null, 2);

function headers(raw: string, now = T0) {
  const stamp = String(Math.floor(now / 1000));
  const signature = createHmac('sha256', key)
    .update('msg_123.' + stamp + '.' + raw)
    .digest('base64');
  return { 'svix-id': 'msg_123', 'svix-signature': 'v1,old v1,' + signature, 'svix-timestamp': stamp };
}
function request(raw: string): IncomingMessage {
  const req = new IncomingMessage(new Socket());
  req.headers = headers(raw);
  req.push(Buffer.from(raw));
  req.push(null);
  return req;
}

test('inbound endpoint rejects forged, modified and expired requests before contacting Resend', async (t) => {
  const s = await startServer({
    RESEND_API_KEY: config.apiKey,
    RESEND_WEBHOOK_SECRET: secret,
    AUTHOR_FORWARD_TO: config.to,
  });
  t.after(() => s.close());
  const client = new Client(s.base);
  const post = (body: string, h?: Record<string, string>) =>
    client.req('POST', '/api/mail/inbound', body, { origin: null, headers: h });
  const raw = event('someone@example.org');
  assert.equal((await post(raw)).status, 401);
  assert.equal((await post(raw + ' ', headers(raw))).status, 401);
  assert.equal((await post(raw, headers(raw, T0 - 301000))).status, 401);
  assert.equal((await post(raw, headers(raw))).status, 200);
  assert.equal((await client.req('POST', '/api/scores', {}, { origin: null })).status, 403);
});

test('one fixed destination, plain text, reply address and stable idempotency key', async () => {
  const raw = event(AUTHOR_EMAIL);
  const calls: RequestInit[] = [];
  const send: typeof fetch = async (url, opts) => {
    if (String(url).includes('/receiving/'))
      return Response.json({
        id,
        to: [AUTHOR_EMAIL],
        subject: 'Feedback',
        text: 'Great game!',
        from: 'Player <player@example.org>',
        html: '<b>HTML</b>',
        attachments: [{ filename: 'shot.png' }],
      });
    calls.push(opts!);
    return Response.json({ id: 'sent' });
  };
  await receiveMail(request(raw), config, T0, send);
  await receiveMail(request(raw), config, T0, send);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    const body = JSON.parse(String(call.body));
    assert.deepEqual(body.to, [config.to]);
    assert.equal(body.reply_to, 'player@example.org');
    assert.match(body.text, /Great game!/);
    assert.equal(body.html, undefined);
    assert.equal(new Headers(call.headers).get('idempotency-key'), 'author/' + id);
  }
  await assert.rejects(
    receiveMail(request(raw), config, T0, async () => new Response(null, { status: 429 })),
    { status: 503 },
  );
});
