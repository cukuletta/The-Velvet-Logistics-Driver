-- Velvet Driver API - veritabanı şeması (Cloudflare D1 / SQLite). Birden fazla kez çalıştırmak güvenlidir.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS ranks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  discord_username TEXT,
  discord_id TEXT UNIQUE,
  rank_id INTEGER REFERENCES ranks(id),
  status TEXT NOT NULL DEFAULT 'roster' CHECK (status IN ('roster','active','archived')),
  counter_baseline INTEGER,            -- kayıttaki teslimat sayacı (koli değil); istatistik bundan sonrasını sayar
  created_at TEXT, activated_at TEXT, archived_at TEXT, archive_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_member_username ON members(lower(discord_username)) WHERE discord_username IS NOT NULL;
CREATE TABLE IF NOT EXISTS managers (
  discord_id TEXT PRIMARY KEY, added_by TEXT NOT NULL, added_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  poll_secret_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  discord_username TEXT NOT NULL,
  claimed_counter INTEGER NOT NULL,
  discord_id TEXT, discord_display TEXT,
  status TEXT NOT NULL CHECK (status IN ('awaiting_discord','pending','approved','rejected','expired')),
  member_id INTEGER REFERENCES members(id),
  approval_message_id TEXT,
  device_issued INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  decided_by TEXT, decided_at TEXT
);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id),
  token_hash TEXT NOT NULL UNIQUE,     -- anahtarın kendisi değil, SHA-256 özeti saklanır
  created_at TEXT NOT NULL, last_seen_at TEXT, revoked_at TEXT, app_version TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, target TEXT, details TEXT
);

-- Başlangıç rütbeleri (üstten alta)
INSERT OR IGNORE INTO ranks (name, position) VALUES
 ('Founder',1),('President',2),('Vice President',3),('Warehouse Manager',4),('Head Driver',5),
 ('Business Partner',6),('Chief Driver',7),('Driver',8),('GTA World Admin',9);

-- Başlangıç kadrosu (henüz uygulamadan kayıt olmamış şoförler)
INSERT OR IGNORE INTO members (full_name, discord_username, status, created_at) VALUES
 ('Grace Smith','capclons','roster',datetime('now')),
 ('Efraim Taariq','21yaman','roster',datetime('now')),
 ('Cody Burton','lotus059','roster',datetime('now')),
 ('Dieter Marino','onuach.u','roster',datetime('now')),
 ('Alex Smith','yetmezbey','roster',datetime('now')),
 ('Albert Harvey','xholland','roster',datetime('now')),
 ('Volker Miller','sirex_0475','roster',datetime('now')),
 ('Todd Mansfield','zero.notorious','roster',datetime('now')),
 ('Glenn Merrick','chichkie','roster',datetime('now')),
 ('Michael Callahan','kahgyhann_30715','roster',datetime('now')),
 ('Molly Maltesante','mokoko1416','roster',datetime('now')),
 ('Lucia Wisniewska','bulgariaismyhometown','roster',datetime('now')),
 ('John Carter','s3nsh1','roster',datetime('now')),
 ('Dylan Ward','metoo59','roster',datetime('now')),
 ('Logan Brooks','biratsizvarmis','roster',datetime('now'));
