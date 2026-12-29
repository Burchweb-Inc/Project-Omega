const assert = require('node:assert/strict');
const test = require('node:test');
const Database = require('better-sqlite3');
const createMigrationModel = require('../migration/model');

const MIGRATION_ID = '002-backfill-implicit-site-admin';

function createDatabase(context) {
  const db = new Database(':memory:');
  context.after(() => db.close());
  return db;
}

function createLegacyUsers(db, { adminColumns = true } = {}) {
  if (!adminColumns) {
    db.exec(`CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL
    )`);
    return;
  }
  db.exec(`CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    is_site_admin INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1
  )`);
}

function insertUser(db, { id, username, name = username, isSiteAdmin = 0, isActive = 1 }) {
  db.prepare(`INSERT INTO users (id, username, name, is_site_admin, is_active)
    VALUES (?, ?, ?, ?, ?)`).run(id, username, name, isSiteAdmin, isActive);
}

test('backfills the legacy implicit admin when it is the only site admin', (context) => {
  const db = createDatabase(context);
  createLegacyUsers(db);
  insertUser(db, { id: 'u-admin', username: 'admin', name: 'Legacy Admin' });
  insertUser(db, { id: 'u-alice', username: 'alice' });
  insertUser(db, { id: 'u-bob', username: 'bob' });

  const migrations = createMigrationModel(db);
  migrations.applyPending();
  migrations.applyPending();

  assert.deepEqual(
    db.prepare('SELECT id, username, name, is_site_admin, is_active FROM users ORDER BY username').all(),
    [
      { id: 'u-admin', username: 'admin', name: 'Legacy Admin', is_site_admin: 1, is_active: 1 },
      { id: 'u-alice', username: 'alice', name: 'alice', is_site_admin: 0, is_active: 1 },
      { id: 'u-bob', username: 'bob', name: 'bob', is_site_admin: 0, is_active: 1 }
    ]
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?').get(MIGRATION_ID).count, 1);
});

test('does not promote admin when another active site admin already exists', (context) => {
  const db = createDatabase(context);
  createLegacyUsers(db);
  insertUser(db, { id: 'u-admin', username: 'admin' });
  insertUser(db, { id: 'u-alice', username: 'alice', isSiteAdmin: 1 });

  createMigrationModel(db).applyPending();

  assert.equal(db.prepare("SELECT is_site_admin FROM users WHERE username = 'admin'").get().is_site_admin, 0);
  assert.equal(db.prepare("SELECT is_site_admin FROM users WHERE username = 'alice'").get().is_site_admin, 1);
});

test('does not let an inactive explicit site admin block the backfill', (context) => {
  const db = createDatabase(context);
  createLegacyUsers(db);
  insertUser(db, { id: 'u-admin', username: 'admin' });
  insertUser(db, { id: 'u-alice', username: 'alice', isSiteAdmin: 1, isActive: 0 });

  createMigrationModel(db).applyPending();

  assert.equal(db.prepare("SELECT is_site_admin FROM users WHERE username = 'admin'").get().is_site_admin, 1);
});

test('does not resurrect a deactivated admin account', (context) => {
  const db = createDatabase(context);
  createLegacyUsers(db);
  insertUser(db, { id: 'u-admin', username: 'admin', isActive: 0 });
  insertUser(db, { id: 'u-alice', username: 'alice' });

  createMigrationModel(db).applyPending();

  assert.equal(db.prepare("SELECT is_site_admin FROM users WHERE username = 'admin'").get().is_site_admin, 0);
  assert.equal(db.prepare("SELECT is_site_admin FROM users WHERE username = 'alice'").get().is_site_admin, 0);
});

test('only matches the exact lowercase legacy admin username', (context) => {
  const db = createDatabase(context);
  createLegacyUsers(db);
  insertUser(db, { id: 'u-admin', username: 'Admin', name: 'Capitalized Admin' });

  createMigrationModel(db).applyPending();

  assert.equal(db.prepare("SELECT is_site_admin FROM users WHERE username = 'Admin'").get().is_site_admin, 0);
});

test('adds missing admin columns before backfilling', (context) => {
  const db = createDatabase(context);
  createLegacyUsers(db, { adminColumns: false });
  db.prepare('INSERT INTO users (id, username, name) VALUES (?, ?, ?)')
    .run('u-admin', 'admin', 'Legacy Admin');
  db.prepare('INSERT INTO users (id, username, name) VALUES (?, ?, ?)')
    .run('u-alice', 'alice', 'Alice');

  createMigrationModel(db).applyPending();

  const columns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
  assert.ok(columns.includes('is_site_admin'));
  assert.ok(columns.includes('is_active'));
  assert.equal(db.prepare("SELECT is_site_admin FROM users WHERE username = 'admin'").get().is_site_admin, 1);
  assert.equal(db.prepare("SELECT is_site_admin FROM users WHERE username = 'alice'").get().is_site_admin, 0);
});

test('is a no-op on a fresh database without a users table', (context) => {
  const db = createDatabase(context);
  const migrations = createMigrationModel(db);

  migrations.applyPending();
  migrations.applyPending();

  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'users'").get().count, 0);
  assert.deepEqual(
    db.prepare('SELECT id FROM schema_migrations ORDER BY id').all().map((row) => row.id),
    ['001-org-direct-properties', MIGRATION_ID]
  );
});
