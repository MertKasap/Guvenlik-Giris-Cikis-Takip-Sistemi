import 'dotenv/config';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
export const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'security_entry_exit',
  // Railway private MySQL uses caching_sha2_password; allow the RSA public-key
  // exchange required by MySQL 8 when the internal connection is not using TLS.
  allowPublicKeyRetrieval: true,
  waitForConnections: true, connectionLimit: 10, dateStrings: true
});
const schema = [
  `CREATE TABLE IF NOT EXISTS users (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(191) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('admin','guard') NOT NULL DEFAULT 'guard',
    active TINYINT(1) NOT NULL DEFAULT 1,
    session_version INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS visits (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    first_name VARCHAR(60) NOT NULL,
    last_name VARCHAR(60) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    entry_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    exit_at DATETIME NULL,
    archived_at DATETIME NULL,
    archived_by BIGINT UNSIGNED NULL,
    method ENUM('qr','manual') NOT NULL,
    receipt_hash CHAR(64) NOT NULL UNIQUE,
    created_by BIGINT UNSIGNED NULL,
    INDEX idx_visits_active (exit_at, entry_at),
    INDEX idx_visits_phone (phone),
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    actor_id BIGINT UNSIGNED NULL,
    visit_id BIGINT UNSIGNED NULL,
    action VARCHAR(40) NOT NULL,
    target_user_id BIGINT UNSIGNED NULL,
    details VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_audit_visit (visit_id),
    INDEX idx_audit_created (created_at),
    INDEX idx_audit_target (target_user_id),
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    recipient_id BIGINT UNSIGNED NOT NULL,
    visit_id BIGINT UNSIGNED NULL,
    type ENUM('entry','exit') NOT NULL,
    title VARCHAR(120) NOT NULL,
    message VARCHAR(255) NOT NULL,
    read_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_notifications_recipient_created (recipient_id, created_at),
    INDEX idx_notifications_recipient_read (recipient_id, read_at),
    FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
];
export async function initDatabase() {
  for (const statement of schema) await db.query(statement);
  // Var olan veritabanlarında yeni alanları ekle; mevcut ziyaret kayıtları korunur.
  async function ensureColumn(table,column,definition){
    const [rows]=await db.execute(
      'SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?',
      [table,column]
    );
    if(!rows.length) await db.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
  await ensureColumn('users','session_version','INT NOT NULL DEFAULT 0');
  await ensureColumn('users','active','TINYINT(1) NOT NULL DEFAULT 1');
  await ensureColumn('visits','archived_at','DATETIME NULL');
  await ensureColumn('visits','archived_by','BIGINT UNSIGNED NULL');
  const [archiveIndexes]=await db.execute(
    "SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='visits' AND INDEX_NAME='idx_visits_archived'"
  );
  if(!archiveIndexes.length) await db.query('ALTER TABLE visits ADD INDEX idx_visits_archived (archived_at)');
  await ensureColumn('audit_logs','target_user_id','BIGINT UNSIGNED NULL');
  await ensureColumn('audit_logs','details','VARCHAR(255) NULL');
  const [auditIndexes]=await db.execute(
    "SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='audit_logs' AND INDEX_NAME='idx_audit_created'"
  );
  if(!auditIndexes.length) await db.query('ALTER TABLE audit_logs ADD INDEX idx_audit_created (created_at)');
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (email && password) {
    if (password.length < 12) throw new Error('ADMIN_PASSWORD en az 12 karakter olmalıdır.');
    const [admins] = await db.query("SELECT id FROM users WHERE role='admin' LIMIT 1");
    if (!admins.length) {
      await db.execute('INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,?)',
        ['İlk Yönetici', email, await bcrypt.hash(password, 12), 'admin']);
      console.log('İlk yönetici hesabı oluşturuldu.');
    } else if (process.env.ADMIN_PASSWORD_RESET_ON_START === 'true') {
      // Mevcut yönetici için açıkça istenen tek seferlik kurtarma. Şifre yalnızca hash olarak saklanır.
      const [matches] = await db.execute(
        'SELECT id FROM users WHERE email=? AND role=? LIMIT 1', [email, 'admin']);
      if (!matches.length) {
        throw new Error('Yönetici şifresi sıfırlanamadı: ADMIN_EMAIL mevcut admin ile eşleşmiyor.');
      }
      await db.execute('UPDATE users SET password_hash=? WHERE id=?',
        [await bcrypt.hash(password, 12), matches[0].id]);
      console.log('Yönetici parola özeti güvenle yeniden oluşturuldu.');
    }
  }

  // Optional one-time bootstrap for the tester account. The password is only
  // stored as a bcrypt hash; an existing account is never overwritten.
  const testerEmail = process.env.TESTER_EMAIL?.trim().toLowerCase();
  const testerPassword = process.env.TESTER_PASSWORD;
  if (testerEmail && testerPassword) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testerEmail) ||
        testerPassword.length < 12 || testerPassword.length > 128) {
      throw new Error('TESTER_EMAIL veya TESTER_PASSWORD geçersiz.');
    }
    const [existingTester] = await db.execute(
      'SELECT id,role FROM users WHERE email=? LIMIT 1', [testerEmail]);
    if (!existingTester.length) {
      const [created] = await db.execute(
        'INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,?)',
        ['Test Kullanıcısı', testerEmail, await bcrypt.hash(testerPassword, 12), 'admin']);
      await db.execute(
        'INSERT INTO audit_logs (target_user_id,action,details) VALUES (?,?,?)',
        [created.insertId, 'staff_create', 'Test hesabı ilk kurulum sırasında oluşturuldu']);
      console.log('Tester yönetici hesabı oluşturuldu.');
    } else if (existingTester[0].role !== 'admin') {
      throw new Error('TESTER_EMAIL mevcut bir güvenlik görevlisi hesabına ait; rolü otomatik değiştirilmedi.');
    } else {
      console.log('Tester yönetici hesabı zaten mevcut; hesap değiştirilmedi.');
    }
  }
}
