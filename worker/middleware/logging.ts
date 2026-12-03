/**
 * 边缘请求日志。
 *
 * 只写 Worker 控制台，不落本地文件；生产排查可用 wrangler tail 查看。
 */
export async function withEdgeRouteLog(request: Request, route: string, handler: () => Promise<Response | null>): Promise<Response | null> {
  const startedAt = performance.now();
  const response = await handler();
  if (!response) return null;
  console.log(
    JSON.stringify({
      event: "edge_route",
      method: request.method,
      path: route,
      status: response.status,
      durationMs: Math.round(performance.now() - startedAt),
    })
  );
  return response;
}
