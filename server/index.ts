import http from 'node:http';
import { createApp } from './app.ts';
import { HOUR } from './auth.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { createMailer } from './mail.ts';

const config = loadConfig(process.env);
const mailer = createMailer(config);
if (process.argv.includes('--check-config')) {
  console.log('Server configuration OK');
  process.exit(0);
}
const db = openDb(config.databasePath);
const app = createApp({ config, db, mailer });
app.maintenance();
const timer = setInterval(app.maintenance, HOUR);
timer.unref();

const server = http.createServer((req, res) => void app.handle(req, res));
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;

server.listen(config.port, config.host, () => {
  const mode = config.production ? 'production' : 'development';
  console.log(`Zombie Land API: http://${config.host}:${config.port} (${mode}, region ${config.region})`);
  console.log(`  database: ${config.databasePath}`);
  console.log(
    `  mail: ${config.mail.mode === 'outbox' ? `outbox → ${config.mail.outboxDir}` : `smtp ${config.mail.smtp.host}`}`,
  );
  console.log(`  static: ${config.staticDir ?? 'off (in development Vite serves the site and proxies /api)'}`);
  if (config.trustProxy && !['127.0.0.1', '::1', 'localhost'].includes(config.host)) {
    console.warn(
      `  WARNING: TRUST_PROXY=1 and listening on ${config.host} — X-Forwarded-For is trusted from any connection;` +
        ` port ${config.port} must be reachable only from the proxy (HOST=127.0.0.1 or a firewall), otherwise the IP limits can be bypassed`,
    );
  }
  if (config.production && config.mail.mode === 'outbox') {
    console.warn('  WARNING: MAIL_MODE=outbox in production — sign-in emails are NOT sent, nobody can sign in');
  }
});

function shutdown() {
  clearInterval(timer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeAllConnections();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
