import { PrismaClient } from "../.generated/client";
import { PrismaTiDBCloud } from "@tidbcloud/prisma-adapter";

export type EdgeDatabaseEnv = {
  DATABASE_URL?: string;
};

export type EdgeDatabaseProbe =
  | { ok: true; durationMs: number }
  | { ok: false; reason: "not_configured" | "unavailable"; durationMs: number };

let cachedClient: PrismaClient | null = null;
let cachedUrl = "";

/**
 * Worker 侧只认环境变量里的连接串。
 * 没有连接串时不构造 Prisma，避免把错误配置带到模块初始化阶段。
 */
export function getEdgeClient(env: EdgeDatabaseEnv): PrismaClient | null {
  const url = env.DATABASE_URL?.trim() ?? "";
  if (!url) return null;

  if (!cachedClient || cachedUrl !== url) {
    cachedClient = new PrismaClient({
      adapter: new PrismaTiDBCloud({ url }),
    });
    cachedUrl = url;
  }

  return cachedClient;
}

export async function probeEdgeDatabase(env: EdgeDatabaseEnv): Promise<EdgeDatabaseProbe> {
  const startedAt = Date.now();
  const client = getEdgeClient(env);

  if (!client) {
    return { ok: false, reason: "not_configured", durationMs: Date.now() - startedAt };
  }

  try {
    await client.$queryRaw`SELECT 1`;
    return { ok: true, durationMs: Date.now() - startedAt };
  } catch (error) {
    console.error("[worker] database probe failed", error);
    return { ok: false, reason: "unavailable", durationMs: Date.now() - startedAt };
  }
}
