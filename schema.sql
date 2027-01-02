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
  counter_baseline INTEGER,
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
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL, last_seen_at TEXT, revoked_at TEXT, app_version TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, target TEXT, details TEXT
);
CREATE TABLE IF NOT EXISTS vehicles (
  vehicle_code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL UNIQUE,
  capacity_cartons INTEGER NOT NULL,
  min_deliveries INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  discord_channel_id TEXT UNIQUE,
  partner_role_id TEXT,
  owner_name TEXT,
  commission_type TEXT NOT NULL DEFAULT 'percent',
  commission_value REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  company_name_snapshot TEXT NOT NULL,
  owner_name_snapshot TEXT,
  commission_type TEXT NOT NULL DEFAULT 'percent',
  commission_value REAL NOT NULL DEFAULT 0,
  requested_cartons INTEGER,
  priority INTEGER NOT NULL DEFAULT 0,
  delivered_cartons INTEGER NOT NULL DEFAULT 0,
  discord_channel_id TEXT,
  summary_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'canceled')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid')),
  started_at TEXT NOT NULL,
  completed_at TEXT,
  paid_by TEXT,
  paid_at TEXT,
  created_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dispatches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispatch_id TEXT NOT NULL UNIQUE,
  source_message_hash TEXT UNIQUE,
  member_id INTEGER NOT NULL REFERENCES members(id),
  device_id INTEGER REFERENCES devices(id),
  vehicle_code TEXT NOT NULL REFERENCES vehicles(vehicle_code),
  company_id INTEGER REFERENCES companies(id),
  order_id INTEGER REFERENCES orders(id),
  company_name_snapshot TEXT NOT NULL,
  dispatch_type TEXT NOT NULL DEFAULT 'partner' CHECK (dispatch_type IN ('partner', 'free_market')),
  started_at TEXT NOT NULL,
  completed_at TEXT,
  loaded_cartons INTEGER,
  delivered_cartons INTEGER,
  run_count INTEGER NOT NULL DEFAULT 0,
  canceled_count INTEGER NOT NULL DEFAULT 0,
  order_counter_start INTEGER,
  order_counter_end INTEGER,
  status TEXT NOT NULL CHECK (status IN ('completed', 'canceled', 'incomplete', 'manual')),
  verification TEXT NOT NULL DEFAULT 'needs_review' CHECK (verification IN ('corroborated', 'needs_review', 'approved', 'rejected', 'unknown')),
  source_kind TEXT NOT NULL DEFAULT 'velvet_driver',
  source_file_hash TEXT,
  source_line_number INTEGER,
  minimal_source_excerpt TEXT,
  parser_version TEXT,
  warnings TEXT,
  approval_message_id TEXT,
  partner_message_id TEXT,
  decided_by TEXT,
  decided_at TEXT,
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  paid_by TEXT,
  paid_at TEXT,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dispatches_member_time ON dispatches(member_id, completed_at);
CREATE INDEX IF NOT EXISTS idx_dispatches_company_time ON dispatches(company_id, completed_at);
CREATE INDEX IF NOT EXISTS idx_dispatches_ledger ON dispatches(company_id, payment_status, verification, status);
CREATE TABLE IF NOT EXISTS dispatch_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispatch_id_fk INTEGER NOT NULL REFERENCES dispatches(id),
  edited_by TEXT NOT NULL,
  edited_at TEXT NOT NULL,
  field_name TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  reason TEXT
);

INSERT OR IGNORE INTO ranks (name, position) VALUES
 ('Founder',1),('President',2),('Vice President',3),('Warehouse Manager',4),('Head Driver',5),
 ('Business Partner',6),('Chief Driver',7),('Senior Driver',8),('Driver',9),('GTA World Admin',10);

INSERT OR IGNORE INTO vehicles (vehicle_code, display_name, capacity_cartons, min_deliveries) VALUES
 ('imperial_ev', 'Imperial EV', 5, 0),
 ('jogger', 'Jogger', 8, 25),
 ('mule', 'Mule', 12, 100),
 ('yankee', 'Yankee', 12, 100),
 ('benson', 'Benson', 15, 250),
 ('pounder', 'Pounder', 20, 500),
 ('phantom', 'Phantom', 30, 1000);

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
