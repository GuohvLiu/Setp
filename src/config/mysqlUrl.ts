/**
 * ============================================================
 * MySQL 连接串解析（config/mysqlUrl.ts）
 * ------------------------------------------------------------
 * 统一解析 host / port / 账号 / 库名，并识别 TLS 参数：
 *   - sslaccept=strict  → 校验证书
 *   - sslaccept=accept  → 加密但不校验证书
 *   - sslmode=verify-full / verify-ca → 校验证书
 *   - sslmode=require / preferred → 加密但不校验证书
 *
 * 返回值只用于建立连接，错误信息不会拼接完整 URL。
 * ============================================================
 */

/** MySQL 连接配置 */
export interface MysqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  /** 仅在连接串显式要求 TLS 时出现 */
  ssl?: { rejectUnauthorized: boolean };
}

/** 从连接串解析 MySQL 各字段；错误信息不拼接完整 URL，避免泄露密码 */
export function parseMysqlUrl(rawUrl: string): MysqlConfig {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("DATABASE_URL 不是合法的 MySQL 连接串");
  }

  if (parsed.protocol !== "mysql:" && parsed.protocol !== "mariadb:") {
    throw new Error("DATABASE_URL 协议必须是 mysql:// 或 mariadb://");
  }

  const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (!parsed.hostname || !database) {
    throw new Error("DATABASE_URL 缺少 host 或 database");
  }

  const ssl = resolveSsl(parsed.searchParams);

  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 3306,
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database,
    ...(ssl ? { ssl } : {}),
  };
}

/** 把 Prisma / MySQL 常见的 TLS 查询参数映射为 mariadb 驱动的 ssl 选项 */
function resolveSsl(params: URLSearchParams): { rejectUnauthorized: boolean } | undefined {
  const accept = params.get("sslaccept")?.toLowerCase();
  const mode = params.get("sslmode")?.toLowerCase();

  if (accept === "strict") return { rejectUnauthorized: true };
  if (accept === "accept") return { rejectUnauthorized: false };
  if (mode === "verify-full" || mode === "verify-ca") return { rejectUnauthorized: true };
  if (mode === "require" || mode === "preferred") return { rejectUnauthorized: false };
  if (mode === "disabled") return undefined;

  return undefined;
}
