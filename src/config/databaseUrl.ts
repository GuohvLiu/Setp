import path from "path";

/**
 * 统一 SQLite 连接串的相对路径基准。
 *
 * Prisma CLI 相对 schema 文件解析 file: 路径，运行时适配器相对进程工作目录解析。
 * 这里统一转成绝对路径，保证迁移、种子、应用和 drift 检查指向同一个库。
 */
export function normalizeDatabaseUrl(rawUrl: string, dbType: "mysql" | "sqlite"): string {
  if (dbType !== "sqlite" || !rawUrl.startsWith("file:")) {
    return rawUrl;
  }

  const filePath = rawUrl.slice("file:".length);
  if (path.isAbsolute(filePath)) {
    return rawUrl;
  }

  return `file:${path.resolve(process.cwd(), filePath).replace(/\\/g, "/")}`;
}
