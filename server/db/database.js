import sqlite3 from 'sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { authService } from '../services/authService.js';
import { liveMessagingEnabled } from '../runtimeMode.js';
import { normalizeEmployeeId, previewAccounts, roles } from '../roles.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'hospital.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

class EnterpriseDatabase {
  constructor() {
    this.db = null;
    this.initialized = false;
    this.transactionTail = Promise.resolve();
    this.initPromise = this.init();
  }

  async init() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    return new Promise((resolve, reject) => {
      this.db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
        if (err) {
          console.error('❌ Failed to open SQLite Enterprise database:', err);
          return reject(err);
        }

        console.log('📦 Connected to Enterprise SQLite Database at:', DB_PATH);

        // Keep statements on this connection in submission order.
        this.db.serialize();
        {
          this.db.run('PRAGMA journal_mode = WAL;');
          this.db.run('PRAGMA foreign_keys = ON;');
          this.db.run('PRAGMA busy_timeout = 5000;');
          this.db.run('PRAGMA synchronous = FULL;');

          // Apply relational schema
          const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
          this.db.exec(schemaSql, async (execErr) => {
            if (execErr) {
              console.error('❌ Failed to apply database schema:', execErr);
              return reject(execErr);
            }
            console.log('✅ Enterprise Relational Tables & B-Tree Indexes initialized successfully (WAL Mode active)');
            try {
              await this.migrateUsersTableIfNeeded();
              await this.migrateWorkspaceRoles();
              await this.migrateEmployeeAccounts();
              if (!liveMessagingEnabled) await this.seedPreviewUsers();
              this.initialized = true;
            } catch (seedErr) {
              return reject(seedErr);
            }
            resolve(this);
          });
        }
      });
    });
  }

  async ready() {
    if (this.initialized) return;
    await this.initPromise;
  }

  run(sql, params) {
    return this.transactionTail.then(() => this.runStatement(sql, params));
  }

  runStatement(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.run(sql, params, function (err) {
        if (err) return reject(err);
        resolve({ lastID: this.lastID, changes: this.changes });
      });
    });
  }

  get(sql, params) {
    return this.transactionTail.then(() => this.getStatement(sql, params));
  }

  getStatement(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.get(sql, params, (err, row) => {
        if (err) return reject(err);
        resolve(row || null);
      });
    });
  }

  all(sql, params) {
    return this.transactionTail.then(() => this.allStatements(sql, params));
  }

  allStatements(sql, params = []) {
    return new Promise((resolve, reject) => {
      this.db.all(sql, params, (err, rows) => {
        if (err) return reject(err);
        resolve(rows || []);
      });
    });
  }

  exec(sql) {
    return this.transactionTail.then(() => this.execStatements(sql));
  }

  execStatements(sql) {
    return new Promise((resolve, reject) => {
      this.db.exec(sql, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  }

  transaction(work) {
    const result = this.transactionTail.then(async () => {
      const connection = {
        run: this.runStatement.bind(this),
        get: this.getStatement.bind(this),
        all: this.allStatements.bind(this)
      };
      await this.execStatements('BEGIN IMMEDIATE');
      try {
        const value = await work(connection);
        await this.execStatements('COMMIT');
        return value;
      } catch (error) {
        await this.execStatements('ROLLBACK').catch(() => {});
        throw error;
      }
    });
    this.transactionTail = result.catch(() => {});
    return result;
  }

  async getStats() {
    await this.ready();
    const convCount = await this.get('SELECT COUNT(*) as count FROM conversations');
    const msgCount = await this.get('SELECT COUNT(*) as count FROM messages');
    const mediaCount = await this.get('SELECT COUNT(*) as count FROM media');
    const journalMode = await this.get('PRAGMA journal_mode');
    const foreignKeys = await this.get('PRAGMA foreign_keys');

    let dbSizeBytes = 0;
    let walSizeBytes = 0;
    try {
      if (fs.existsSync(DB_PATH)) dbSizeBytes = fs.statSync(DB_PATH).size;
      const walPath = `${DB_PATH}-wal`;
      if (fs.existsSync(walPath)) walSizeBytes = fs.statSync(walPath).size;
    } catch (e) {}

    return {
      engine: 'SQLite 3 (Enterprise WAL Mode)',
      status: 'operational',
      path: DB_PATH,
      journalMode: journalMode?.journal_mode || 'wal',
      foreignKeys: foreignKeys?.foreign_keys === 1 ? 'enabled' : 'disabled',
      tables: {
        conversations: convCount?.count || 0,
        messages: msgCount?.count || 0,
        media: mediaCount?.count || 0
      },
      fileSize: {
        bytes: dbSizeBytes,
        formatted: `${(dbSizeBytes / 1024).toFixed(1)} KB`,
        walBytes: walSizeBytes,
        walFormatted: `${(walSizeBytes / 1024).toFixed(1)} KB`
      }
    };
  }

  async integrityCheck() {
    await this.ready();
    const result = await this.all('PRAGMA integrity_check');
    const isOk = result.length === 1 && result[0].integrity_check === 'ok';
    return {
      status: isOk ? 'passed' : 'issues_detected',
      details: result.map(r => r.integrity_check),
      timestamp: new Date().toISOString()
    };
  }

  async exportSnapshot(destination) {
    await this.ready();
    const source = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READONLY);
    try {
      await new Promise((resolve, reject) => {
        source.run('VACUUM INTO ?', [destination], error => error ? reject(error) : resolve());
      });
    } finally {
      await new Promise(resolve => source.close(resolve));
    }
  }

  async clearAllData() {
    await this.ready();
    return this.transaction(async tx => {
      await tx.run('DELETE FROM messages');
      await tx.run('DELETE FROM media');
      await tx.run('DELETE FROM conversations');
      await tx.run('DELETE FROM audit_traces');
      await tx.run(`UPDATE whatsapp_replies SET draft = NULL WHERE draft IS NOT NULL`);
      await tx.run(`UPDATE whatsapp_inbox
        SET payload = NULL, completed_at = ?, last_error = 'CLEARED'
        WHERE payload IS NOT NULL`, [Date.now()]);
      console.log('🧹 Enterprise Database: Purged all conversations, messages, media, and audit traces.');
      return { success: true };
    });
  }

  // ─── USER & RBAC QUERIES ──────────────────────────────────────────────────

  async getUserByEmployeeId(employeeId) {
    await this.ready();
    return this.get('SELECT * FROM users WHERE employee_id = ? COLLATE NOCASE AND disabled_at IS NULL', [employeeId]);
  }

  async getUserById(id) {
    await this.ready();
    return await this.get('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL', [id]);
  }

  async updateUserLastLogin(account) {
    const result = await this.run(`UPDATE users SET last_login = ?
      WHERE id = ? AND session_version = ? AND temporary_password_expires_at IS NULL AND disabled_at IS NULL`,
    [new Date().toISOString(), account.id, account.session_version]);
    return result.changes === 1;
  }

  async listUsers() {
    await this.ready();
    const rows = await this.all(`SELECT id, employee_id, email, name, role, role_label, initials, department,
      permissions, created_at, last_login FROM users WHERE disabled_at IS NULL ORDER BY id ASC`);
    return rows.map(r => ({
      ...r,
      permissions: typeof r.permissions === 'string' ? JSON.parse(r.permissions) : r.permissions
    }));
  }

  async migrateEmployeeAccounts() {
    const users = new Set((await this.all('PRAGMA table_info(users)')).map(column => column.name));
    const messages = new Set((await this.all('PRAGMA table_info(messages)')).map(column => column.name));
    const { sql } = await this.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'");
    const emailConstraint = /(\bemail\s+VARCHAR\(255\))\s+UNIQUE\b/i;
    const rebuild = emailConstraint.test(sql);

    // SQLite requires disabling FK actions before a transactional table rebuild.
    // The reference check below runs before commit and enforcement is restored on exit.
    if (rebuild) await this.exec('PRAGMA foreign_keys = OFF');
    try {
      await this.transaction(async tx => {
        if (!users.has('employee_id')) await tx.run('ALTER TABLE users ADD COLUMN employee_id TEXT COLLATE NOCASE');
        if (!users.has('disabled_at')) await tx.run('ALTER TABLE users ADD COLUMN disabled_at DATETIME');
        if (!users.has('temporary_password_expires_at')) await tx.run('ALTER TABLE users ADD COLUMN temporary_password_expires_at INTEGER');
        if (!users.has('session_version')) await tx.run('ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0');
        if (!messages.has('staff_user_id')) await tx.run('ALTER TABLE messages ADD COLUMN staff_user_id INTEGER');
        if (!messages.has('staff_employee_id')) await tx.run('ALTER TABLE messages ADD COLUMN staff_employee_id TEXT');
        const accounts = await tx.all('SELECT id, email, employee_id, disabled_at, role FROM users ORDER BY id');
        const seen = new Map();
        for (const account of accounts) {
          const preview = !liveMessagingEnabled && !account.employee_id && !account.disabled_at
            ? previewAccounts.find(candidate => candidate.role === account.role && candidate.email === account.email.toLowerCase())
            : null;
          const employeeId = normalizeEmployeeId(account.employee_id || preview?.employeeId);
          if (!employeeId && !account.disabled_at && account.role !== 'admin') {
            throw new Error('DMH Employee ID required for account ' + account.id);
          }
          if (!employeeId) continue;
          if (seen.has(employeeId)) {
            throw new Error(`Conflicting DMH Employee IDs for accounts ${seen.get(employeeId)} and ${account.id}`);
          }
          seen.set(employeeId, account.id);
          if (employeeId !== account.employee_id) {
            await tx.run('UPDATE users SET employee_id = ? WHERE id = ?', [employeeId, account.id]);
          }
        }

        if (rebuild) {
          const table = await tx.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'");
          const replacement = table.sql.replace(/^CREATE TABLE\s+["`\[]?users["`\]]?/i, 'CREATE TABLE users_new')
            .replace(emailConstraint, '$1');
          const sequence = await tx.get("SELECT seq FROM sqlite_sequence WHERE name = 'users'");
          const objects = await tx.all(`SELECT sql FROM sqlite_master
            WHERE tbl_name = 'users' AND type IN ('index', 'trigger') AND sql IS NOT NULL`);
          await tx.run(replacement);
          await tx.run('INSERT INTO users_new SELECT * FROM users');
          await tx.run('DROP TABLE users');
          await tx.run('ALTER TABLE users_new RENAME TO users');
          if (sequence) {
            await tx.run("DELETE FROM sqlite_sequence WHERE name = 'users'");
            await tx.run("INSERT INTO sqlite_sequence (name, seq) VALUES ('users', ?)", [sequence.seq]);
          }
          for (const object of objects) await tx.run(object.sql);
          if ((await tx.all('PRAGMA foreign_key_check')).length) throw new Error('Foreign key check failed after account migration');
        }

        await tx.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_employee_id ON users(employee_id COLLATE NOCASE)');
        await tx.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_admin_email
          ON users(LOWER(email)) WHERE disabled_at IS NULL AND role = 'admin'`);

        const { user_version } = await tx.get('PRAGMA user_version');
        if (user_version === 0) {
          // Add the second day once, using the original 24-hour deadline as the starting point.
          await tx.run(`UPDATE users SET temporary_password_expires_at = temporary_password_expires_at + ?
            WHERE disabled_at IS NULL AND temporary_password_expires_at IS NOT NULL`, [24 * 60 * 60 * 1000]);
          await tx.run('PRAGMA user_version = 1');
        }
      });
    } finally {
      if (rebuild) await this.exec('PRAGMA foreign_keys = ON');
    }
  }

  async createEmployee({ name, email, employeeId, hash, salt, expiresAt, role }) {
    const { label, permissions } = roles[role];
    const initials = name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase();
    return this.transaction(async tx => {
      const existing = await tx.get('SELECT id, role, disabled_at FROM users WHERE employee_id = ? COLLATE NOCASE', [employeeId]);
      if (existing) {
        if (existing.disabled_at === null) return 'employeeId';
        const originalRole = ['doctor', 'nurse', 'director'].includes(existing.role) ? 'staff' : existing.role;
        if (originalRole !== role) return 'restoreRole';

        await tx.run(`UPDATE users
          SET name = ?, email = ?, initials = ?, password_hash = ?, salt = ?,
            temporary_password_expires_at = ?, disabled_at = NULL, session_version = session_version + 1
          WHERE id = ?`, [name, email, initials, hash, salt, expiresAt, existing.id]);
        return existing.id;
      }
      const entry = await tx.run(`INSERT INTO users
        (name, email, employee_id, password_hash, salt, temporary_password_expires_at, role, role_label, initials, permissions, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, email, employeeId, hash, salt, expiresAt, role, label, initials, JSON.stringify(permissions), new Date().toISOString()]);
      return entry.lastID;
    });
  }

  async setPersonalPassword(account, { hash, salt }) {
    const result = await this.run(`UPDATE users
      SET password_hash = ?, salt = ?, temporary_password_expires_at = NULL, session_version = session_version + 1
      WHERE id = ? AND session_version = ? AND disabled_at IS NULL
        AND (temporary_password_expires_at IS NULL
          OR temporary_password_expires_at > (julianday('now') - 2440587.5) * 86400000)`,
    [hash, salt, account.id, account.session_version]);
    return result.changes === 1;
  }

  async resetEmployeePassword(account, mayResetMediclaim, { hash, salt, expiresAt }) {
    const result = await this.run(`UPDATE users
      SET password_hash = ?, salt = ?, temporary_password_expires_at = ?, session_version = session_version + 1
      WHERE id = ? AND session_version = ? AND disabled_at IS NULL
        AND (role IN ('staff', 'doctor', 'nurse', 'director') OR (? AND role = 'mediclaim_admin'))`,
    [hash, salt, expiresAt, account.id, account.session_version, Number(mayResetMediclaim)]);
    return result.changes === 1;
  }

  async removeEmployee(id, mayRemoveMediclaim) {
    const result = await this.run(`UPDATE users
      SET disabled_at = ?, password_hash = '', salt = ''
      WHERE id = ? AND disabled_at IS NULL AND
        (role IN ('staff', 'doctor', 'nurse', 'director') OR (? AND role = 'mediclaim_admin'))`,
    [new Date().toISOString(), id, Number(mayRemoveMediclaim)]);
    return result.changes === 1;
  }

  async migrateUsersTableIfNeeded() {
    try {
      const tableInfo = await this.get("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'");
      if (tableInfo && tableInfo.sql) {
        const hasDoctor = tableInfo.sql.includes('doctor');
        const hasDepartment = tableInfo.sql.includes('department');
        if (!hasDoctor || !hasDepartment) {
          console.log('🔄 Migrating users table to support comprehensive clinical roles & departments...');
          await this.exec(`
            PRAGMA foreign_keys = OFF;
            BEGIN TRANSACTION;
            CREATE TABLE IF NOT EXISTS users_v2 (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              email VARCHAR(255) UNIQUE NOT NULL,
              password_hash TEXT NOT NULL,
              salt TEXT NOT NULL,
              name VARCHAR(255) NOT NULL,
              role VARCHAR(32) NOT NULL CHECK(role IN ('admin', 'doctor', 'nurse', 'director', 'staff')),
              role_label VARCHAR(128) NOT NULL,
              initials VARCHAR(8) NOT NULL,
              department VARCHAR(128) NOT NULL DEFAULT 'General Medicine',
              permissions TEXT NOT NULL DEFAULT '[]',
              created_at DATETIME NOT NULL,
              last_login DATETIME
            );
            INSERT OR IGNORE INTO users_v2 (id, email, password_hash, salt, name, role, role_label, initials, department, permissions, created_at, last_login)
              SELECT id, email, password_hash, salt, name, role, role_label, initials, 'General Medicine', permissions, created_at, last_login FROM users;
            DROP TABLE users;
            ALTER TABLE users_v2 RENAME TO users;
            CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
            CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
            COMMIT;
            PRAGMA foreign_keys = ON;
          `);
          console.log('✅ Users table successfully migrated to RBAC V2.');
        }
      }
    } catch (err) {
      console.warn('⚠️ User table migration notice:', err.message);
    }
  }

  async migrateWorkspaceRoles() {
    const { sql } = await this.get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'");
    const roleConstraint = /CHECK\s*\(\s*role\s+IN\s*\(([^)]+)\)\s*\)/i;
    const constraint = sql.match(roleConstraint);
    if (!constraint || constraint[1].includes("'mediclaim_admin'")) return;

    const newTable = sql
      .replace(/^CREATE TABLE\s+["`\[]?users["`\]]?/i, 'CREATE TABLE users_new')
      .replace(roleConstraint, `CHECK(role IN (${constraint[1]}, 'mediclaim_admin'))`);
    const existingObjects = await this.all(`
      SELECT sql FROM sqlite_master
      WHERE tbl_name = 'users' AND type IN ('index', 'trigger') AND sql IS NOT NULL
    `);
    try {
      await this.exec(`
        BEGIN IMMEDIATE;
        ${newTable};
        INSERT INTO users_new SELECT * FROM users;
        UPDATE sqlite_sequence SET seq = MAX(
          seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'users'), 0)
        ) WHERE name = 'users_new';
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;
        ${existingObjects.map(({ sql }) => `${sql};`).join('\n')}
        COMMIT;
      `);
    } catch (error) {
      await this.exec('ROLLBACK;').catch(() => {});
      throw error;
    }
  }

  async seedPreviewUsers() {
    for (const account of previewAccounts) {
      const existing = await this.get('SELECT id FROM users WHERE employee_id = ? COLLATE NOCASE', [account.employeeId]);
      if (existing) continue;
      if (account.role === 'admin'
        && await this.get("SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND role = 'admin'", [account.email])) continue;

      const { hash, salt } = authService.hashPassword(account.password);
      const { label, permissions } = roles[account.role];
      await this.run(`
        INSERT INTO users (email, password_hash, salt, name, role, role_label, initials, permissions, created_at, employee_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [account.email, hash, salt, account.name, account.role, label, account.initials, JSON.stringify(permissions), new Date().toISOString(), account.employeeId]);
    }
  }


}

export const db = new EnterpriseDatabase();
export { DB_PATH };

