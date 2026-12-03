/**
 * 边缘测试账号初始化。
 *
 * 只在 RUNMODE=mocks 使用的独立测试库执行，不参与 Node 正式 seed。
 * 账号、角色与菜单权限都落在测试库里，正式库不会出现这两个账号。
 */

const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const mariadb = require("mariadb");

const ROOT = path.resolve(__dirname, "../..");
const EDGE_ADMIN = {
  username: "edgeAdmin",
  password: "EdgeAdmin@2026",
  realName: "Edge Admin",
  email: "edgeAdmin@example.com",
  isSuper: 0,
  role: "admin",
};
const EDGE_SUPER_ADMIN = {
  username: "edgeSuperAdmin",
  password: "EdgeSuper@2026",
  realName: "Edge Super Admin",
  email: "edgeSuperAdmin@example.com",
  isSuper: 1,
  role: "superAdmin",
};

function readDatabaseUrl() {
  const candidates = ["worker/.dev.vars", ".env.edge.local"];
  for (const relative of candidates) {
    const file = path.join(ROOT, relative);
    if (!fs.existsSync(file)) continue;
    const line = fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .find((item) => /^\s*DATABASE_URL\s*=/.test(item));
    if (line) return line.replace(/^\s*DATABASE_URL\s*=\s*/, "").trim().replace(/^["']|["']$/g, "");
  }
  throw new Error("未找到 DATABASE_URL，请先配置 worker/.dev.vars 或 .env.edge.local");
}

function connectionOptions() {
  const parsed = new URL(readDatabaseUrl());
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 3306),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(parsed.pathname.replace(/^\/+/, "")),
    ssl: { rejectUnauthorized: true },
    connectTimeout: 15000,
  };
}

async function ensureUser(conn, profile) {
  const hash = await bcrypt.hash(profile.password, 10);
  await conn.query(
    `INSERT INTO users
      (username, password_hash, real_name, email, status, is_super, must_change_password, is_deleted, token_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, 0, 0, 0, NOW(3), NOW(3))
     ON DUPLICATE KEY UPDATE
      password_hash = VALUES(password_hash),
      real_name = VALUES(real_name),
      email = VALUES(email),
      status = 1,
      is_super = VALUES(is_super),
      must_change_password = 0,
      is_deleted = 0,
      deleted_at = NULL,
      updated_at = NOW(3)`,
    [profile.username, hash, profile.realName, profile.email, profile.isSuper]
  );

  const rows = await conn.query("SELECT id FROM users WHERE username = ?", [profile.username]);
  if (rows.length !== 1) throw new Error(`用户 ${profile.username} 写入后无法定位`);
  const userId = Number(rows[0].id);

  const roles = await conn.query("SELECT id, code FROM roles WHERE code = ?", [profile.role]);
  if (roles.length !== 1) throw new Error(`角色 ${profile.role} 不存在，请先执行 db:prepare`);
  const roleId = Number(roles[0].id);

  await conn.query("DELETE FROM user_roles WHERE user_id = ?", [userId]);
  await conn.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [userId, roleId]);
  return { userId, roleId };
}

async function main() {
  const conn = await mariadb.createConnection(connectionOptions());
  try {
    const admin = await ensureUser(conn, EDGE_ADMIN);
    const superAdmin = await ensureUser(conn, EDGE_SUPER_ADMIN);
    console.log(`edgeAdmin id=${admin.userId} role=${EDGE_ADMIN.role}`);
    console.log(`edgeSuperAdmin id=${superAdmin.userId} role=${EDGE_SUPER_ADMIN.role}`);
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(`seed-failed code=${error.code || "unknown"} message=${error.message}`);
  process.exit(1);
});
