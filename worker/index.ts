/**
 * Setp 边缘测试 Worker。
 *
 * RUNMODE=mocks 时只提供探针和一套固定测试账号的认证闭环；
 * 正式 Node 服务不加载这些路由，原有 Express 逻辑保持不变。
 */

import { probeEdgeDatabase } from "./db/prisma";
import type { EdgeEnv } from "./env";
import { AuthError, captcha, login, logout, profile, refresh } from "./auth/mock-login";
import { fail, json, ok, preflight } from "./http";
import { withEdgeRouteLog } from "./middleware/logging";
import { handleEdgeRoutes } from "./routes/edgeRoutes";

const worker = {
  async fetch(request: Request, env: EdgeEnv): Promise<Response> {
    if (env.RUNMODE !== "mocks") {
      return json(503, {
        status: "fail",
        code: "RUNMODE_MISMATCH",
        msg: "Worker 仅接受 RUNMODE=mocks",
      });
    }

    if (request.method === "OPTIONS") return preflight();

    const { pathname } = new URL(request.url);
    const route = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;

    try {
      if (route === "/live" || route === "/ready") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return fail(405, 10404, "METHOD_NOT_ALLOWED");
        }

        if (route === "/live") {
          return ok({ status: "ok", mode: "mocks", probe: "live" });
        }

        const probe = await probeEdgeDatabase(env);
        if (!probe.ok) {
          const notConfigured = probe.reason === "not_configured";
          return json(503, {
            status: "fail",
            mode: "mocks",
            probe: "ready",
            scope: "mysql",
            code: notConfigured ? "DATABASE_NOT_CONFIGURED" : "DATABASE_UNAVAILABLE",
            msg: notConfigured ? "未配置 DATABASE_URL" : "测试库连接失败",
            durationMs: probe.durationMs,
          });
        }

        return ok({ status: "ok", mode: "mocks", probe: "ready", scope: "mysql", database: "ok", durationMs: probe.durationMs });
      }

      if (route === "/api/v1/captcha") {
        if (request.method !== "GET" && request.method !== "HEAD") return fail(405, 10404, "METHOD_NOT_ALLOWED");
        return ok(captcha(), "CAPTCHA_GENERATED");
      }

      if (route === "/api/v1/auth/login") {
        if (request.method !== "POST") return fail(405, 10404, "METHOD_NOT_ALLOWED");
        return ok(await login(request, env), "LOGIN_SUCCESS");
      }

      if (route === "/api/v1/auth/profile") {
        if (request.method !== "POST") return fail(405, 10404, "METHOD_NOT_ALLOWED");
        return ok(await profile(request, env));
      }

      if (route === "/api/v1/auth/refresh") {
        if (request.method !== "POST") return fail(405, 10404, "METHOD_NOT_ALLOWED");
        return ok(await refresh(request, env), "REFRESH_SUCCESS");
      }

      if (route === "/api/v1/auth/logout") {
        if (request.method !== "POST") return fail(405, 10404, "METHOD_NOT_ALLOWED");
        await logout(request, env);
        return ok(null, "LOGOUT_SUCCESS");
      }

      const edgeResponse = await withEdgeRouteLog(request, route, () => handleEdgeRoutes(request, env, route));
      if (edgeResponse) return edgeResponse;

      return fail(404, 10404, "NOT_FOUND");
    } catch (error) {
      if (error instanceof AuthError) {
        return fail(error.status, error.code, error.msg, error.params);
      }
      console.error("[worker] unhandled request error", error);
      return fail(500, 10500, "SYSTEM_ERROR");
    }
  },
};

export default worker;
