/**
 * ============================================================
 * Prisma 6.17 配置文件（prisma.config.ts，项目根目录）
 * ------------------------------------------------------------
 * CLI 命令（generate / migrate / studio）从这里读取 schema 与 migrations 路径，
 * 连接串由 schema.prisma 的 env("DATABASE_URL") 提供
 *
 * 切库规则：
 *   DB_TYPE=sqlite → prisma/schema.prisma + prisma/migrations/sqlite
 *   DB_TYPE=mysql  → prisma/schema.mysql.prisma + prisma/migrations/mysql
 *
 * 因此客户只需要改 .env 的 DB_TYPE 与 DATABASE_URL，
 * db:generate / db:deploy / db:seed / db:rebuild 会自动走对应库。
 * ============================================================
 */

import path from "path";
import dotenv from "dotenv";
import dotenvExpand from "dotenv-expand";
import { defineConfig } from "prisma/config";

dotenvExpand.expand(dotenv.config());

/** SQLite 相对路径按项目根目录归一化，避免 CLI 与运行时指向不同文件 */
function normalizeSqliteUrl(rawUrl: string): string {
  if (!rawUrl.startsWith("file:")) return rawUrl;

  const filePath = rawUrl.slice("file:".length);
  if (path.isAbsolute(filePath)) return rawUrl;

  return `file:${path.resolve(process.cwd(), filePath).replace(/\\/g, "/")}`;
}

const dbType = process.env.DB_TYPE === "mysql" ? "mysql" : "sqlite";
const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl && dbType === "sqlite") {
  process.env.DATABASE_URL = normalizeSqliteUrl(databaseUrl);
}
const schema = dbType === "mysql" ? "prisma/schema.mysql.prisma" : "prisma/schema.prisma";
const migrationsPath = `prisma/migrations/${dbType}`;

export default defineConfig({
  schema,
  migrations: {
    path: migrationsPath,
    seed: "tsx prisma/seed.ts",
  },
});
