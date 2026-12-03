/**
 * 边缘侧响应工具。
 *
 * 保持和 Node 侧一致的 { code, msg, params?, data, timestamp } 结构，
 * 前端不需要为 mocks 环境单独改解析逻辑。
 */

const BASE_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
};

export function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: BASE_HEADERS });
}

export function ok<T>(data: T, msg = "SUCCESS"): Response {
  return json(200, { code: 200, msg, data, timestamp: Date.now() });
}

export function fail(status: number, code: number, msg: string, params?: Record<string, string | number | boolean>): Response {
  return json(status, {
    code,
    msg,
    ...(params ? { params } : {}),
    data: null,
    timestamp: Date.now(),
  });
}

export function empty(status: number): Response {
  return new Response(null, { status, headers: BASE_HEADERS });
}

export function preflight(): Response {
  return empty(204);
}
