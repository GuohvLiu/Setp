/**
 * Setp 边缘测试 Worker
 *
 * 这一版只提供存活探针，用来确认 Worker 能独立构建和运行；
 * 不接数据库、不加载业务路由，也不参与正式 Node 服务。
 */

type Env = {
  RUNMODE?: string;
};

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: JSON_HEADERS,
  });
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (env.RUNMODE !== "mocks") {
      return json(503, {
        status: "fail",
        code: "RUNMODE_MISMATCH",
        msg: "Worker 仅接受 RUNMODE=mocks",
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return json(405, {
        status: "fail",
        code: "METHOD_NOT_ALLOWED",
        msg: "探针接口只接受 GET 或 HEAD",
      });
    }

    const { pathname } = new URL(request.url);

    if (pathname === "/live") {
      return json(200, {
        status: "ok",
        mode: "mocks",
        probe: "live",
      });
    }

    if (pathname === "/ready") {
      return json(200, {
        status: "ok",
        mode: "mocks",
        probe: "ready",
        scope: "runtime-only",
      });
    }

    return json(404, {
      status: "fail",
      code: "NOT_FOUND",
      msg: "接口不存在",
    });
  },
};

export default worker;
