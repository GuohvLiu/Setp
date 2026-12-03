/**
 * 边缘测试登录。
 *
 * 只实现 mock 环境需要的认证闭环：固定账号、双令牌、会话落库、profile。
 * 账号密码和角色仍来自测试库；正式 Node 服务不会加载这份代码。
 */

import { getEdgeClient } from "../db/prisma";
import type { EdgeEnv } from "../env";
import { loadEdgeRbac } from "./rbac";
import { constantTimeEqual, durationToMs, hashEdgeToken, signEdgeToken, verifyEdgeToken } from "./jwt";

const ACCESS_FALLBACK = "15m";
const REFRESH_FALLBACK = "7d";
const MOCK_ACCOUNTS: Record<string, { password: string; allowSuper: boolean }> = {
  edgeAdmin: { password: "EdgeAdmin@2026", allowSuper: false },
  edgeSuperAdmin: { password: "EdgeSuper@2026", allowSuper: true },
};

export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    readonly msg: string,
    readonly params?: Record<string, string | number | boolean>
  ) {
    super(msg);
    this.name = "AuthError";
  }
}

function getClient(env: EdgeEnv) {
  const client = getEdgeClient(env);
  if (!client) throw new AuthError(503, 10501, "DATABASE_NOT_CONFIGURED");
  return client;
}

function getSecret(env: EdgeEnv): string {
  const secret = env.JWT_SECRET?.trim();
  if (!secret) throw new AuthError(503, 10500, "JWT_NOT_CONFIGURED");
  return secret;
}

function readBearer(request: Request): string {
  const header = request.headers.get("authorization") || "";
  if (!header.startsWith("Bearer ")) throw new AuthError(401, 10101, "UNAUTHORIZED");
  const token = header.slice(7).trim();
  if (!token) throw new AuthError(401, 10101, "UNAUTHORIZED");
  return token;
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = (await request.json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid");
    return body as Record<string, unknown>;
  } catch {
    throw new AuthError(422, 10003, "PARAM_INVALID", { field: "body" });
  }
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new AuthError(422, 10003, "PARAM_INVALID", { field });
  }
  return value;
}

type SessionState = {
  usable: boolean;
  mustChangePassword: boolean;
  userId: number;
};

async function getSessionState(env: EdgeEnv, payload: { userId: number; sid?: number; v: number }): Promise<SessionState> {
  const sid = Number(payload.sid);
  if (!Number.isInteger(sid) || sid <= 0) return { usable: false, mustChangePassword: false, userId: payload.userId };

  const client = getClient(env);
  const row = await client.refreshToken.findUnique({
    where: { id: sid },
    select: {
      revoked: true,
      expiresAt: true,
      user: { select: { tokenVersion: true, isDeleted: true, status: true, mustChangePassword: true } },
    },
  });

  if (!row || row.revoked || row.expiresAt.getTime() <= Date.now()) {
    return { usable: false, mustChangePassword: false, userId: payload.userId };
  }
  if (!row.user || row.user.isDeleted !== 0 || row.user.status !== 1) {
    return { usable: false, mustChangePassword: false, userId: payload.userId };
  }
  if (row.user.tokenVersion !== payload.v) {
    return { usable: false, mustChangePassword: false, userId: payload.userId };
  }
  return { usable: true, mustChangePassword: row.user.mustChangePassword === 1, userId: payload.userId };
}

async function requireAccess(request: Request, env: EdgeEnv) {
  const token = readBearer(request);
  const payload = await verifyEdgeToken(token, getSecret(env));
  if (!payload || payload.type !== "access") throw new AuthError(401, 10103, "TOKEN_INVALID");

  const session = await getSessionState(env, payload);
  if (!session.usable) throw new AuthError(401, 10103, "TOKEN_INVALID");
  if (session.mustChangePassword) throw new AuthError(403, 20015, "PASSWORD_CHANGE_REQUIRED");

  return payload;
}

async function createSession(
  env: EdgeEnv,
  user: { id: number; username: string; tokenVersion: number; isSuper: number }
): Promise<{ token: string; refreshToken: string }> {
  const client = getClient(env);
  const refreshToken = await signEdgeToken(
    {
      userId: user.id,
      username: user.username,
      type: "refresh",
      v: user.tokenVersion,
      isSuper: user.isSuper,
    },
    getSecret(env),
    durationToMs(env.JWT_REFRESH_EXPIRES_IN, REFRESH_FALLBACK)
  );

  await client.refreshToken.updateMany({ where: { userId: user.id, revoked: false }, data: { revoked: true } });
  const created = await client.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: await hashEdgeToken(refreshToken),
      expiresAt: new Date(Date.now() + durationToMs(env.JWT_REFRESH_EXPIRES_IN, REFRESH_FALLBACK)),
    },
    select: { id: true },
  });

  const token = await signEdgeToken(
    {
      userId: user.id,
      username: user.username,
      type: "access",
      v: user.tokenVersion,
      isSuper: user.isSuper,
      sid: created.id,
    },
    getSecret(env),
    durationToMs(env.JWT_EXPIRES_IN, ACCESS_FALLBACK)
  );

  return { token, refreshToken };
}

export async function login(request: Request, env: EdgeEnv) {
  const body = await readJson(request);
  const username = requireText(body.username, "username").trim();
  const password = requireText(body.password, "password");

  const account = MOCK_ACCOUNTS[username];
  if (!account) throw new AuthError(404, 20001, "USER_NOT_EXIST");
  if (!constantTimeEqual(password, account.password)) throw new AuthError(401, 20003, "USER_PASSWORD_ERROR");
  if (account.allowSuper && env.EDGE_ALLOW_SUPER !== "true") {
    throw new AuthError(403, 10104, "PERMISSION_DENIED", { field: "EDGE_ALLOW_SUPER" });
  }

  const client = getClient(env);
  const user = await client.user.findFirst({ where: { username, isDeleted: 0 } });
  if (!user) throw new AuthError(500, 10500, "EDGE_USER_NOT_SEEDED");
  if (user.status === 2) throw new AuthError(403, 20016, "USER_PENDING_APPROVAL");
  if (user.status === 0) throw new AuthError(403, 20004, "USER_DISABLED");

  const loginAt = new Date();
  await client.loginAttempt.deleteMany({ where: { username } });
  await client.user.update({ where: { id: user.id }, data: { lastLoginAt: loginAt } });

  const tokens = await createSession(env, user);
  const rbac = await loadEdgeRbac(client, user.id);

  return {
    token: tokens.token,
    refreshToken: tokens.refreshToken,
    userInfo: {
      id: user.id,
      username: user.username,
      realName: user.realName,
      status: user.status,
      createdAt: user.createdAt,
      lastLoginAt: loginAt,
      mustChangePassword: user.mustChangePassword === 1,
      role: rbac.role,
      roles: rbac.roles,
      permissions: rbac.permissions,
      menus: rbac.menus,
    },
  };
}

export async function profile(request: Request, env: EdgeEnv) {
  const payload = await requireAccess(request, env);
  const client = getClient(env);
  const user = await client.user.findFirst({ where: { id: payload.userId, isDeleted: 0 } });
  if (!user) throw new AuthError(404, 20001, "USER_NOT_EXIST");

  const rbac = await loadEdgeRbac(client, user.id);
  return {
    id: user.id,
    username: user.username,
    realName: user.realName,
    email: user.email,
    status: user.status,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    mustChangePassword: user.mustChangePassword === 1,
    role: rbac.role,
    roles: rbac.roles,
    permissions: rbac.permissions,
    menus: rbac.menus,
  };
}

export async function refresh(request: Request, env: EdgeEnv) {
  const body = await readJson(request);
  const refreshToken = requireText(body.refreshToken, "refreshToken");
  const payload = await verifyEdgeToken(refreshToken, getSecret(env));
  if (!payload || payload.type !== "refresh") throw new AuthError(401, 10103, "TOKEN_INVALID");

  const client = getClient(env);
  const stored = await client.refreshToken.findUnique({ where: { tokenHash: await hashEdgeToken(refreshToken) } });
  if (!stored || stored.userId !== payload.userId || stored.expiresAt.getTime() <= Date.now()) {
    throw new AuthError(401, 10103, "TOKEN_INVALID");
  }
  if (stored.revoked) {
    await client.refreshToken.updateMany({ where: { userId: payload.userId, revoked: false }, data: { revoked: true } });
    throw new AuthError(401, 10103, "TOKEN_INVALID");
  }

  const user = await client.user.findFirst({
    where: { id: payload.userId, isDeleted: 0 },
    select: { id: true, username: true, status: true, tokenVersion: true, isSuper: true },
  });
  if (!user || user.status !== 1 || user.tokenVersion !== payload.v) throw new AuthError(401, 10103, "TOKEN_INVALID");

  const newRefreshToken = await signEdgeToken(
    {
      userId: user.id,
      username: user.username,
      type: "refresh",
      v: user.tokenVersion,
      isSuper: user.isSuper,
    },
    getSecret(env),
    durationToMs(env.JWT_REFRESH_EXPIRES_IN, REFRESH_FALLBACK)
  );

  const claimed = await client.refreshToken.updateMany({ where: { id: stored.id, revoked: false }, data: { revoked: true } });
  if (claimed.count !== 1) throw new AuthError(401, 10103, "TOKEN_INVALID");

  const created = await client.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: await hashEdgeToken(newRefreshToken),
      expiresAt: new Date(Date.now() + durationToMs(env.JWT_REFRESH_EXPIRES_IN, REFRESH_FALLBACK)),
    },
    select: { id: true },
  });

  const token = await signEdgeToken(
    {
      userId: user.id,
      username: user.username,
      type: "access",
      v: user.tokenVersion,
      isSuper: user.isSuper,
      sid: created.id,
    },
    getSecret(env),
    durationToMs(env.JWT_EXPIRES_IN, ACCESS_FALLBACK)
  );

  return { token, refreshToken: newRefreshToken };
}

export async function logout(request: Request, env: EdgeEnv) {
  const payload = await requireAccess(request, env);
  const client = getClient(env);
  await client.refreshToken.updateMany({ where: { userId: payload.userId, revoked: false }, data: { revoked: true } });
  return null;
}

export function captcha() {
  const captchaId = crypto.randomUUID();
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40">' +
    '<rect width="120" height="40" fill="#f3f5f9"/>' +
    '<text x="18" y="29" font-size="24" font-family="monospace" fill="#1f2937" letter-spacing="4">1234</text>' +
    "</svg>";
  return {
    captchaId,
    img: svg,
    expiresIn: 120,
    devCode: "1234",
  };
}

export { requireAccess as requireEdgeAccess };
