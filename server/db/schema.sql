-- ═══════════════════════════════════════════════════════════════════════
-- DEENANATH MANGESHKAR HOSPITAL & RESEARCH CENTER
-- Enterprise Relational Schema - WhatsApp-Outlook Bridge Engine
-- ═══════════════════════════════════════════════════════════════════════

-- 1. Conversations (Patient Triage Threads)
CREATE TABLE IF NOT EXISTS conversations (
  phone VARCHAR(32) PRIMARY KEY,
  name VARCHAR(255) NOT NULL DEFAULT 'Unknown Patient',
  status VARCHAR(64) NOT NULL DEFAULT '🟡 Pending',
  priority VARCHAR(64) NOT NULL DEFAULT '🟢 Normal',
  assigned_to VARCHAR(255) DEFAULT 'Unassigned',
  first_contact DATETIME,
  last_inbound DATETIME,
  last_outbound DATETIME,
  response_time_min INTEGER DEFAULT 0,
  total_messages INTEGER DEFAULT 0,
  unread_count INTEGER DEFAULT 0,
  media_count INTEGER DEFAULT 0,
  outlook_thread_id TEXT,
  outlook_message_id TEXT,
  tags TEXT DEFAULT '[]',
  notes TEXT DEFAULT '',
  last_updated DATETIME
);

CREATE INDEX IF NOT EXISTS idx_conversations_status ON conversations(status);
CREATE INDEX IF NOT EXISTS idx_conversations_priority ON conversations(priority);
CREATE INDEX IF NOT EXISTS idx_conversations_last_inbound ON conversations(last_inbound DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_last_updated ON conversations(last_updated DESC);

-- 2. Messages (Inbound WhatsApp & Outbound Doctor Outlook Replies)
CREATE TABLE IF NOT EXISTS messages (
  id BIGINT PRIMARY KEY,
  phone VARCHAR(32) NOT NULL,
  name VARCHAR(255),
  direction VARCHAR(32) NOT NULL,
  timestamp DATETIME NOT NULL,
  date VARCHAR(16),
  time VARCHAR(16),
  hour INTEGER,
  day_of_week VARCHAR(16),
  message_text TEXT,
  media_type VARCHAR(32) DEFAULT 'text',
  media_filename TEXT DEFAULT '',
  handled_by VARCHAR(255) DEFAULT 'bridge',
  staff_user_id INTEGER,
  staff_employee_id TEXT,
  response_time_min INTEGER,
  outlook_message_id TEXT,
  conversation_id TEXT,
  delivery_status VARCHAR(32) DEFAULT 'delivered',
  FOREIGN KEY (phone) REFERENCES conversations(phone) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_phone ON messages(phone);
CREATE INDEX IF NOT EXISTS idx_messages_timestamp ON messages(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_messages_direction ON messages(direction);

-- 3. Clinical Media & Diagnostic Attachments
CREATE TABLE IF NOT EXISTS media (
  id BIGINT PRIMARY KEY,
  phone VARCHAR(32) NOT NULL,
  name VARCHAR(255),
  direction VARCHAR(32) NOT NULL,
  timestamp DATETIME NOT NULL,
  date VARCHAR(16),
  media_type VARCHAR(32) NOT NULL,
  filename TEXT NOT NULL,
  mime_type VARCHAR(128),
  caption TEXT,
  whatsapp_media_id TEXT,
  outlook_message_id TEXT,
  size_est VARCHAR(32),
  FOREIGN KEY (phone) REFERENCES conversations(phone) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_media_phone ON media(phone);
CREATE INDEX IF NOT EXISTS idx_media_timestamp ON media(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_media_type ON media(media_type);

-- 4. Hospital System Configuration & Channel Credentials
CREATE TABLE IF NOT EXISTS system_config (
  key VARCHAR(64) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at DATETIME NOT NULL
);

-- 5. Automation Audit Logs & Pipeline Traces
CREATE TABLE IF NOT EXISTS audit_traces (
  trace_id VARCHAR(64) PRIMARY KEY,
  pipeline VARCHAR(64) NOT NULL,
  title TEXT NOT NULL,
  status VARCHAR(32) NOT NULL,
  steps TEXT NOT NULL DEFAULT '[]',
  metadata TEXT DEFAULT '{}',
  duration_ms INTEGER DEFAULT 0,
  created_at DATETIME NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_traces_created ON audit_traces(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_traces_pipeline ON audit_traces(pipeline);
CREATE INDEX IF NOT EXISTS idx_audit_traces_status ON audit_traces(status);

-- 6. Hospital Staff & Administrators (RBAC Authentication)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email VARCHAR(255) NOT NULL,
  employee_id TEXT COLLATE NOCASE,
  disabled_at DATETIME,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  temporary_password_expires_at INTEGER,
  session_version INTEGER NOT NULL DEFAULT 0,
  name VARCHAR(255) NOT NULL,
  role VARCHAR(32) NOT NULL CHECK(role IN ('admin', 'doctor', 'nurse', 'director', 'staff', 'mediclaim_admin')),
  role_label VARCHAR(128) NOT NULL,
  initials VARCHAR(8) NOT NULL,
  department VARCHAR(128) NOT NULL DEFAULT 'General Medicine',
  permissions TEXT NOT NULL DEFAULT '[]',
  created_at DATETIME NOT NULL,
  last_login DATETIME
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- Pending webhook work and compact, persistent deduplication keys.
CREATE TABLE IF NOT EXISTS whatsapp_inbox (
  seq INTEGER PRIMARY KEY,
  channel_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  phone TEXT NOT NULL,
  payload TEXT,
  has_media INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  available_at INTEGER NOT NULL,
  media_attempts INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER,
  last_error TEXT,
  UNIQUE (channel_id, provider_id)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_inbox_pending_phone
  ON whatsapp_inbox(phone, seq) WHERE payload IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_whatsapp_inbox_pending_time
  ON whatsapp_inbox(has_media, available_at, seq) WHERE payload IS NOT NULL;

-- Record a staff send before making an external request. An ambiguous result
-- must be reviewed because Meta may have accepted it before the connection failed.
CREATE TABLE IF NOT EXISTS whatsapp_replies (
  user_id INTEGER NOT NULL,
  operation_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  state TEXT NOT NULL,
  draft TEXT,
  provider_id TEXT,
  local_message_id INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, operation_key)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_replies_open
  ON whatsapp_replies (state) WHERE state IN ('sending', 'uncertain');


CREATE TABLE IF NOT EXISTS attachment_names (
  operation_key TEXT PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE COLLATE NOCASE
);

-- Remove the retired WhatsApp password recovery data from existing deployments.
DROP TABLE IF EXISTS admin_recovery;

CREATE TABLE IF NOT EXISTS expired_documents (
  filename TEXT PRIMARY KEY NOT NULL,
  expired_at INTEGER NOT NULL,
  removed_at INTEGER
);
