import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export function createDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      created_at  INTEGER NOT NULL,
      last_seen   INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rounds (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      room_code   TEXT NOT NULL,
      game        TEXT NOT NULL,
      count       INTEGER NOT NULL,
      result      TEXT NOT NULL,
      host_id     TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rounds_room ON rounds(room_code);
    CREATE INDEX IF NOT EXISTS idx_rounds_host ON rounds(host_id);
  `);
  const cols = db.pragma('table_info(users)');
  if (!cols.some((c) => c.name === 'avatar')) {
    db.exec("ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''");
  }
  return db;
}
