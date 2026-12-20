import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue, StatementSync } from 'node:sqlite';

/**
 * Миграции схемы: номер = индекс + 1, хранится в PRAGMA user_version и применяется при старте.
 * Применённые миграции не править — только дописывать новые в конец.
 * Время везде — миллисекунды Unix. Коды и токены — только хеши (base64url).
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    lang TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_user ON sessions(user_id, created_at);
  CREATE INDEX sessions_expires ON sessions(expires_at);

  -- Коды входа. Адрес и IP — HMAC с секретом сервера; строки живут сутки ради лимитов частоты.
  -- code_hash, consent и ip обнуляются, как только код использован, сгорел или устарел.
  CREATE TABLE auth_codes (
    id INTEGER PRIMARY KEY,
    email_hash TEXT NOT NULL,
    ip_hash TEXT NOT NULL,
    code_hash TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    lang TEXT NOT NULL,
    consent TEXT,
    ip TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX auth_codes_email ON auth_codes(email_hash, created_at);
  CREATE INDEX auth_codes_ip ON auth_codes(ip_hash, created_at);

  -- Журнал согласий: кто, когда, какой документ какой версии принял (granted = 1) или отозвал (0).
  CREATE TABLE consents (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    doc TEXT NOT NULL,
    version TEXT NOT NULL,
    granted INTEGER NOT NULL,
    region TEXT NOT NULL,
    at INTEGER NOT NULL,
    ip TEXT
  ) STRICT;
  CREATE INDEX consents_user ON consents(user_id, doc, id);
  CREATE INDEX consents_ip_at ON consents(at) WHERE ip IS NOT NULL;

  CREATE TABLE best_scores (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    score INTEGER NOT NULL,
    level INTEGER NOT NULL,
    meta TEXT,
    at INTEGER NOT NULL,
    PRIMARY KEY (user_id, mode)
  ) STRICT;
  CREATE INDEX best_scores_top ON best_scores(mode, score DESC, at);

  CREATE TABLE score_history (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    score INTEGER NOT NULL,
    level INTEGER NOT NULL,
    meta TEXT,
    at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX score_history_user ON score_history(user_id, mode, id);
  `,
  // 2: общий предел писем в час на сервер и ночная уборка считают коды по времени
  `CREATE INDEX auth_codes_created ON auth_codes(created_at);`,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export interface Db {
  raw: DatabaseSync;
  get<T>(sql: string, ...params: SQLInputValue[]): T | undefined;
  all<T>(sql: string, ...params: SQLInputValue[]): T[];
  run(sql: string, ...params: SQLInputValue[]): { changes: number; lastInsertRowid: number };
  tx<T>(fn: () => T): T;
  close(): void;
}

/** Открывает базу (':memory:' или путь к файлу) и догоняет схему до последней миграции */
export function openDb(file: string): Db {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000 });
  if (file !== ':memory:') raw.exec('PRAGMA journal_mode = WAL');
  raw.exec('PRAGMA secure_delete = ON'); // удалённые строки затираются нулями, а не остаются в свободных страницах

  const cache = new Map<string, StatementSync>();
  const stmt = (sql: string) => {
    let s = cache.get(sql);
    if (!s) {
      s = raw.prepare(sql);
      cache.set(sql, s);
    }
    return s;
  };
  let depth = 0;
  const db: Db = {
    raw,
    get: <T>(sql: string, ...params: SQLInputValue[]) => stmt(sql).get(...params) as T | undefined,
    all: <T>(sql: string, ...params: SQLInputValue[]) => stmt(sql).all(...params) as T[],
    run(sql, ...params) {
      const r = stmt(sql).run(...params);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    tx<T>(fn: () => T): T {
      if (depth > 0) return fn();
      raw.exec('BEGIN IMMEDIATE');
      depth++;
      try {
        const out = fn();
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
    close: () => raw.close(),
  };

  const version = db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
  if (version > MIGRATIONS.length) {
    throw new Error(`database schema v${version} is newer than this server (v${MIGRATIONS.length})`);
  }
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.tx(() => {
      raw.exec(MIGRATIONS[v]);
      raw.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return db;
}
