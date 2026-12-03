import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEDULE, GOLFERS } from './seed.js';
import { nameKey } from './parse.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS league (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  invite_code TEXT NOT NULL,
  salary_cap INTEGER NOT NULL DEFAULT 100,
  roster_size INTEGER NOT NULL DEFAULT 4,
  playoff_teams INTEGER NOT NULL DEFAULT 8,
  advance_after_1 INTEGER NOT NULL DEFAULT 6,
  advance_after_2 INTEGER NOT NULL DEFAULT 4,
  champion_by TEXT NOT NULL DEFAULT 'final_event'
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  owner_name TEXT NOT NULL,
  team_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash TEXT NOT NULL,
  is_commissioner INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tournaments (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  course TEXT NOT NULL DEFAULT '',
  lock_at TEXT NOT NULL,
  stage INTEGER NOT NULL DEFAULT 0,
  is_final INTEGER NOT NULL DEFAULT 0,
  feed_id TEXT,
  payout_table TEXT
);
CREATE TABLE IF NOT EXISTS feed_cache (
  path TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS feed_calls (at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS golfers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  default_price INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS field (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  golfer_id INTEGER NOT NULL REFERENCES golfers(id),
  price INTEGER NOT NULL,
  payout INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tournament_id, golfer_id)
);
CREATE TABLE IF NOT EXISTS picks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  golfer_id INTEGER NOT NULL REFERENCES golfers(id),
  price INTEGER NOT NULL,
  PRIMARY KEY (user_id, tournament_id, golfer_id)
);
`;

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);
  // Columns added after the first release; a saved league gets them on startup.
  addColumn(db, 'tournaments', 'feed_id', 'TEXT'); // null = match by name, '' = off
  addColumn(db, 'tournaments', 'payout_table', 'TEXT'); // JSON list, first place first
  return db;
}

function addColumn(db, table, column, type) {
  const exists = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function seedLeague(db) {
  const addT = db.prepare('INSERT INTO tournaments (name, course, lock_at, stage) VALUES (?, ?, ?, ?)');
  for (const row of SCHEDULE) addT.run(...row);
  const addG = db.prepare('INSERT OR IGNORE INTO golfers (name, name_key, default_price) VALUES (?, ?, ?)');
  for (const [name, price] of GOLFERS) addG.run(name, nameKey(name), price);
}
