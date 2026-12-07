const ID = '002-backfill-implicit-site-admin';
const ADMIN_USERNAME = 'admin';

function up(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(users)').all().map((column) => column.name));
  // A fresh database has no users table yet; the application creates it on boot.
  if (!columns.has('username')) return;

  // Older releases added these columns during model initialization. Keep this
  // backfill safe when migrations run before the application has started.
  if (!columns.has('is_site_admin')) {
    db.exec('ALTER TABLE users ADD COLUMN is_site_admin INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns.has('is_active')) {
    db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))');
  }

  // Releases before this migration treated the username `admin` as a site admin in
  // every environment. Preserve that access only when no active explicit admin
  // exists, so an upgraded database keeps its administrator without granting a
  // second one or reviving a deactivated account.
  db.prepare(`UPDATE users SET is_site_admin = 1
    WHERE username = ?
      AND COALESCE(is_site_admin, 0) = 0
      AND is_active = 1
      AND NOT EXISTS (
        SELECT 1 FROM users AS explicit_admin
        WHERE COALESCE(explicit_admin.is_site_admin, 0) = 1
          AND explicit_admin.is_active = 1
      )`).run(ADMIN_USERNAME);
}

module.exports = { ID, up };
