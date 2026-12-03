/**
 * 边缘只读路由子集。
 *
 * 只处理测试环境需要的前台/管理端查询，写操作仍留在 Node 正式服务。
 * 路由白名单在这里显式列出，help、mail、PDF、opsTask、upload 和完整健康检查不会被注册。
 */

import { getEdgeClient } from "../db/prisma";
import type { EdgeEnv } from "../env";
import { AuthError, requireEdgeAccess } from "../auth/mock-login";
import { loadEdgeRbac } from "../auth/rbac";
import type { PrismaClient } from "../.generated/client";
import { fail, ok } from "../http";

type EdgeClient = PrismaClient;
type AccessPayload = {
  userId: number;
  username: string;
  isSuper: number;
};

type MenuRow = {
  id: number;
  parentId: number;
  name: string;
  type: string;
  path: string | null;
  component: string | null;
  icon: string | null;
  group: string | null;
  permission: string | null;
  sort: number;
  status: number;
  visible: number;
};

type ConfigRow = {
  id: number;
  configKey: string;
  configValue: string | null;
  description: string | null;
  editable: number;
  configScope: string;
  configGroup: string;
  readScope: string;
  valueType: string;
  defaultValue: string | null;
  validationJson: string | null;
  envKey: string | null;
  restartRequired: number;
  sort: number;
  status: number;
  createdAt: Date;
  updatedAt: Date;
};

type ConfigMeta = {
  scope: "system" | "super";
  group: string;
  readScope: "all" | "super";
  type: "string" | "number" | "boolean" | "enum" | "json";
  defaultValue: string;
  validation: Record<string, unknown>;
  envKey?: string;
  sort: number;
  description: string;
};

const PUBLIC_CONFIG_KEYS = [
  "appVersion",
  "site_name",
  "site_description",
  "copyright",
  "default_locale",
  "register_enabled",
  "seller_name",
  "contact_email",
  "legal_version",
  "legal_update_date",
  "legal_effective_date",
] as const;

const PUBLIC_CONFIG_META: Record<string, ConfigMeta> = {
  appVersion: {
    scope: "super",
    group: "site",
    readScope: "all",
    type: "string",
    defaultValue: "0.1",
    validation: { maxLength: 50 },
    sort: 9,
    description: "该系统软件版本",
  },
  site_name: {
    scope: "super",
    group: "site",
    readScope: "all",
    type: "string",
    defaultValue: "V3TM",
    validation: { maxLength: 100 },
    sort: 10,
    description: "站点名称，前台与登录页展示",
  },
  site_description: {
    scope: "super",
    group: "site",
    readScope: "all",
    type: "string",
    defaultValue: "SOFTWARE DESC.",
    validation: { maxLength: 500 },
    sort: 11,
    description: "站点描述，用于前台与分享摘要",
  },
  copyright: {
    scope: "super",
    group: "site",
    readScope: "all",
    type: "string",
    defaultValue: "© 2026 V3TM",
    validation: { maxLength: 200 },
    sort: 12,
    description: "页脚版权文案",
  },
  default_locale: {
    scope: "system",
    group: "general",
    readScope: "all",
    type: "string",
    defaultValue: "zh-cn",
    validation: { maxLength: 20 },
    sort: 20,
    description: "默认语言",
  },
  register_enabled: {
    scope: "system",
    group: "general",
    readScope: "all",
    type: "boolean",
    defaultValue: "false",
    validation: {},
    sort: 22,
    description: "自助注册开关",
  },
  seller_name: {
    scope: "super",
    group: "legal",
    readScope: "all",
    type: "string",
    defaultValue: "Your Company",
    validation: { maxLength: 200 },
    sort: 50,
    description: "运营主体名称",
  },
  contact_email: {
    scope: "super",
    group: "legal",
    readScope: "all",
    type: "string",
    defaultValue: "contact@example.com",
    validation: { maxLength: 200, format: "email" },
    sort: 51,
    description: "对外联系邮箱",
  },
  legal_version: {
    scope: "super",
    group: "legal",
    readScope: "all",
    type: "string",
    defaultValue: "V0.1",
    validation: { maxLength: 50 },
    sort: 52,
    description: "法务条款版本号",
  },
  legal_update_date: {
    scope: "super",
    group: "legal",
    readScope: "all",
    type: "string",
    defaultValue: "2026-10-20",
    validation: { maxLength: 20, format: "date" },
    sort: 53,
    description: "法务条款更新日期",
  },
  legal_effective_date: {
    scope: "super",
    group: "legal",
    readScope: "all",
    type: "string",
    defaultValue: "2026-10-20",
    validation: { maxLength: 20, format: "date" },
    sort: 54,
    description: "法务条款生效日期",
  },
};

function requireClient(env: EdgeEnv): EdgeClient {
  const client = getEdgeClient(env);
  if (!client) throw new AuthError(503, 10501, "DATABASE_NOT_CONFIGURED");
  return client;
}

function paramInvalid(field: string): AuthError {
  return new AuthError(422, 10003, "PARAM_INVALID", { field });
}

function readInt(url: URL, name: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw paramInvalid(name);
  return value;
}

function readOptionalInt(url: URL, name: string, min: number, max: number): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw paramInvalid(name);
  return value;
}

function readOptionalText(url: URL, name: string, maxLength: number): string | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw.trim() === "") return undefined;
  const value = raw.trim();
  if (value.length > maxLength) throw paramInvalid(name);
  return value;
}

function methodNotAllowed(): Response {
  return fail(405, 10404, "METHOD_NOT_ALLOWED");
}

async function requirePermission(client: EdgeClient, userId: number, permission: string): Promise<void> {
  const userRoles = await client.userRole.findMany({
    where: { userId, role: { status: 1 } },
    include: { role: { include: { menus: { include: { menu: true } } } } },
  });

  const allowed = userRoles.some((userRole) =>
    userRole.role.menus.some(
      (roleMenu) => roleMenu.menu.permission === permission && roleMenu.menu.status === 1 && roleMenu.menu.isDeleted === 0
    )
  );

  if (!allowed) throw new AuthError(403, 10104, "PERMISSION_DENIED", { permission });
}

async function authenticate(request: Request, env: EdgeEnv, permission?: string): Promise<AccessPayload> {
  const payload = (await requireEdgeAccess(request, env)) as AccessPayload;
  if (permission) {
    await requirePermission(requireClient(env), payload.userId, permission);
  }
  return payload;
}

function parsePathNumber(route: string, pattern: RegExp, field: string): number | null {
  const match = route.match(pattern);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isInteger(value) || value <= 0) throw paramInvalid(field);
  return value;
}

function menuNode(row: MenuRow): Record<string, unknown> {
  return {
    id: row.id,
    parentId: row.parentId,
    name: row.name,
    type: row.type,
    path: row.path ?? "",
    component: row.component ?? "",
    icon: row.icon ?? "",
    menu_group: row.group ?? "",
    permission: row.permission ?? "",
    sort: row.sort,
    status: row.status,
    visible: row.visible,
    children: [] as Record<string, unknown>[],
  };
}

function buildMenuTree(rows: MenuRow[]): Record<string, unknown>[] {
  const map = new Map<number, Record<string, unknown>>();
  for (const row of rows) map.set(row.id, menuNode(row));

  const roots: Record<string, unknown>[] = [];
  for (const node of map.values()) {
    const parentId = Number(node.parentId);
    const parent = map.get(parentId);
    if (parentId === 0 || !parent) roots.push(node);
    else (parent.children as Record<string, unknown>[]).push(node);
  }

  const sortTree = (nodes: Record<string, unknown>[]): void => {
    nodes.sort((left, right) => Number(left.sort) - Number(right.sort) || Number(left.id) - Number(right.id));
    for (const node of nodes) sortTree(node.children as Record<string, unknown>[]);
  };
  sortTree(roots);
  return roots;
}

function safeJsonObject(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function configDto(row: ConfigRow, meta?: ConfigMeta): Record<string, unknown> {
  const stored = row.configValue ?? "";
  const value = stored.trim() === "" ? (meta?.defaultValue ?? row.defaultValue ?? "") : stored;
  const parsedValidation = safeJsonObject(row.validationJson);
  return {
    id: row.id,
    configKey: row.configKey,
    configValue: value,
    description: meta?.description ?? row.description ?? "",
    editable: (meta?.scope ?? row.configScope) === "system" ? row.editable : 0,
    configScope: meta?.scope ?? row.configScope,
    configGroup: meta?.group ?? row.configGroup ?? "",
    readScope: meta?.readScope ?? row.readScope,
    valueType: meta?.type ?? row.valueType,
    defaultValue: meta?.defaultValue ?? row.defaultValue ?? "",
    validation: meta?.validation ?? (Object.keys(parsedValidation).length > 0 ? parsedValidation : null),
    sensitive: false,
    envKey: meta?.envKey ?? row.envKey ?? null,
    restartRequired: row.restartRequired,
    sort: meta?.sort ?? row.sort,
    status: row.status,
    source: stored.trim() === "" ? "default" : "db",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function notificationDto(row: {
  id: number;
  userId: number;
  category: string;
  title: string;
  content: string;
  titleKey: string | null;
  contentKey: string | null;
  type: string;
  data: string;
  source: string;
  link: string;
  senderId: number | null;
  batchId: string | null;
  templateKey: string | null;
  emailStatus: string;
  emailError: string | null;
  isRead: number;
  readAt: Date | null;
  createdAt: Date;
}): Record<string, unknown> {
  return {
    id: row.id,
    userId: row.userId,
    category: row.category,
    title: row.title,
    content: row.content,
    titleKey: row.titleKey ?? null,
    contentKey: row.contentKey ?? null,
    type: row.type,
    data: safeJsonObject(row.data),
    source: row.source || "",
    link: row.link || "",
    senderId: row.senderId ?? null,
    batchId: row.batchId ?? null,
    templateKey: row.templateKey ?? null,
    emailStatus: row.emailStatus || "none",
    emailError: row.emailError ?? null,
    isRead: row.isRead,
    readAt: row.readAt ?? null,
    createdAt: row.createdAt,
  };
}

function trendWindows(): { start: Date; end: Date; date: string }[] {
  const today = new Date();
  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const windows: { start: Date; end: Date; date: string }[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const start = new Date(base - offset * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const date = start.toISOString().slice(0, 10);
    windows.push({ start, end, date });
  }
  return windows;
}

/**
 * 返回 null 表示不匹配任何边缘路由，由入口统一返回 404。
 */
export async function handleEdgeRoutes(request: Request, env: EdgeEnv, route: string): Promise<Response | null> {
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  const client = requireClient(env);

  if (route === "/api/v1/config/public") {
    if (method !== "GET") return methodNotAllowed();
    const rows = await client.systemConfig.findMany({
      where: { status: 1, configKey: { in: [...PUBLIC_CONFIG_KEYS] } },
    });
    const list = rows
      .map((row) => configDto(row as ConfigRow, PUBLIC_CONFIG_META[row.configKey]))
      .sort((left, right) => Number(left.sort) - Number(right.sort) || Number(left.id) - Number(right.id));
    return ok(list);
  }

  if (route === "/api/v1/config/all") {
    if (method !== "GET") return methodNotAllowed();
    await authenticate(request, env);
    const rows = await client.systemConfig.findMany({
      where: { status: 1, readScope: "all" },
      orderBy: [{ sort: "asc" }, { id: "asc" }],
    });
    return ok(rows.map((row) => configDto(row as ConfigRow, PUBLIC_CONFIG_META[row.configKey])));
  }

  if (route === "/api/v1/dict/all") {
    if (method !== "GET") return methodNotAllowed();
    const types = await client.dictType.findMany({
      where: { status: 1 },
      include: { data: { where: { status: 1 }, orderBy: { sort: "asc" } } },
    });
    return ok(
      types.map((type) => ({
        typeCode: type.typeCode,
        typeName: type.typeName,
        items: type.data.map((item) => ({ label: item.label, value: item.value })),
      }))
    );
  }

  const dictTypeCode = route.match(/^\/api\/v1\/dict\/type\/([^/]+)$/);
  if (dictTypeCode) {
    if (method !== "GET") return methodNotAllowed();
    const typeCode = decodeURIComponent(dictTypeCode[1]);
    const type = await client.dictType.findUnique({
      where: { typeCode },
      include: { data: { where: { status: 1 }, orderBy: { sort: "asc" } } },
    });
    if (!type) throw new AuthError(404, 30001, "DICT_TYPE_NOT_FOUND");
    return ok(type.data.map((item) => ({ label: item.label, value: item.value })));
  }

  if (route === "/api/v1/dict/admin/types") {
    if (method !== "GET") return methodNotAllowed();
    await authenticate(request, env, "superAdmin:dictCenter:list");
    const page = readInt(url, "page", 1, 1, Number.MAX_SAFE_INTEGER);
    const pageSize = readInt(url, "pageSize", 10, 1, 100);
    const keyword = readOptionalText(url, "keyword", 100);
    const status = readOptionalInt(url, "status", 0, 1);
    const where: Record<string, unknown> = {};
    if (keyword) where.OR = [{ typeCode: { contains: keyword } }, { typeName: { contains: keyword } }];
    if (status !== undefined) where.status = status;

    const [total, rows] = await Promise.all([
      client.dictType.count({ where }),
      client.dictType.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { _count: { select: { data: true } } },
      }),
    ]);

    return ok({
      list: rows.map((row) => ({
        id: row.id,
        typeCode: row.typeCode,
        typeName: row.typeName,
        status: row.status,
        remark: row.remark,
        dataCount: row._count.data,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      total,
      page,
      pageSize,
    });
  }

  if (route === "/api/v1/dict/admin/data") {
    if (method !== "GET") return methodNotAllowed();
    await authenticate(request, env, "superAdmin:dictCenter:list");
    const typeId = readInt(url, "typeId", 0, 1, Number.MAX_SAFE_INTEGER);
    if (!typeId) throw paramInvalid("typeId");
    const page = readInt(url, "page", 1, 1, Number.MAX_SAFE_INTEGER);
    const pageSize = readInt(url, "pageSize", 10, 1, 100);
    const keyword = readOptionalText(url, "keyword", 100);
    const status = readOptionalInt(url, "status", 0, 1);
    const where: Record<string, unknown> = { dictTypeId: typeId };
    if (keyword) where.OR = [{ label: { contains: keyword } }, { value: { contains: keyword } }];
    if (status !== undefined) where.status = status;

    const [total, rows] = await Promise.all([
      client.dictData.count({ where }),
      client.dictData.findMany({
        where,
        orderBy: [{ sort: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return ok({ list: rows, total, page, pageSize });
  }

  if (route === "/api/v1/user/list") {
    if (method !== "GET") return methodNotAllowed();
    const payload = await authenticate(request, env, "adminCenter:user:list");
    const page = readInt(url, "page", 1, 1, Number.MAX_SAFE_INTEGER);
    const pageSize = readInt(url, "pageSize", 10, 1, 100);
    const username = readOptionalText(url, "username", 50);
    const realName = readOptionalText(url, "realName", 50);
    const status = readOptionalInt(url, "status", 0, 2);
    const where: Record<string, unknown> = { isDeleted: 0, ...(payload.isSuper !== 1 ? { isSuper: 0 } : {}) };
    if (username) where.username = { contains: username };
    if (realName) where.realName = { contains: realName };
    if (status !== undefined) where.status = status;

    const [total, rows] = await Promise.all([
      client.user.count({ where }),
      client.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { roles: { include: { role: true } } },
      }),
    ]);

    return ok({
      list: rows.map((row) => ({
        id: row.id,
        username: row.username,
        realName: row.realName,
        email: row.email,
        status: row.status,
        lastLoginAt: row.lastLoginAt,
        createdAt: row.createdAt,
        roles: row.roles.map((item) => item.role.code),
      })),
      total,
      page,
      pageSize,
    });
  }

  const userId = parsePathNumber(route, /^\/api\/v1\/user\/(\d+)$/, "id");
  if (userId !== null) {
    if (method !== "GET") return methodNotAllowed();
    const payload = await authenticate(request, env, "adminCenter:user:list");
    const row = await client.user.findFirst({
      where: { id: userId, isDeleted: 0, ...(payload.isSuper !== 1 ? { isSuper: 0 } : {}) },
      include: { roles: { include: { role: true } } },
    });
    if (!row) throw new AuthError(404, 20001, "USER_NOT_EXIST");
    return ok({
      id: row.id,
      username: row.username,
      realName: row.realName,
      email: row.email,
      status: row.status,
      lastLoginAt: row.lastLoginAt,
      createdAt: row.createdAt,
      roles: row.roles.map((item) => item.role.code),
    });
  }

  if (route === "/api/v1/role/list") {
    if (method !== "GET") return methodNotAllowed();
    await authenticate(request, env, "superAdmin:role:list");
    const rows = await client.role.findMany({
      orderBy: { id: "asc" },
      include: { menus: { include: { menu: true } } },
    });
    return ok(
      rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        description: row.description,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        menuIds: row.menus.map((item) => item.menuId),
        permissions: row.menus.map((item) => item.menu.permission).filter((permission): permission is string => !!permission),
      }))
    );
  }

  const roleId = parsePathNumber(route, /^\/api\/v1\/role\/(\d+)$/, "id");
  if (roleId !== null) {
    if (method !== "GET") return methodNotAllowed();
    await authenticate(request, env, "superAdmin:role:list");
    const row = await client.role.findUnique({
      where: { id: roleId },
      include: { menus: { include: { menu: true } } },
    });
    if (!row) throw new AuthError(404, 40003, "ROLE_NOT_FOUND");
    return ok({
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      menuIds: row.menus.map((item) => item.menuId),
      permissions: row.menus.map((item) => item.menu.permission).filter((permission): permission is string => !!permission),
    });
  }

  if (route === "/api/v1/menu/tree") {
    if (method !== "GET") return methodNotAllowed();
    const payload = await authenticate(request, env);
    const rbac = await loadEdgeRbac(client, payload.userId);
    return ok(rbac.menus);
  }

  if (route === "/api/v1/menu/list") {
    if (method !== "GET") return methodNotAllowed();
    await authenticate(request, env, "superAdmin:menu:list");
    const rows = await client.menu.findMany({ where: { isDeleted: 0 }, orderBy: { sort: "asc" } });
    return ok(buildMenuTree(rows as MenuRow[]));
  }

  if (route === "/api/v1/menu/deleted") {
    if (method !== "GET") return methodNotAllowed();
    await authenticate(request, env, "superAdmin:menu:list");
    const rows = await client.menu.findMany({ where: { isDeleted: 1 }, orderBy: { updatedAt: "desc" } });
    const all = await client.menu.findMany({ select: { id: true, name: true } });
    const names = new Map(all.map((row) => [row.id, row.name]));
    return ok(
      rows.map((row) => ({
        id: row.id,
        parentId: row.parentId,
        name: row.name,
        type: row.type,
        path: row.path,
        component: row.component,
        icon: row.icon,
        menu_group: row.group,
        permission: row.permission,
        sort: row.sort,
        status: row.status,
        visible: row.visible,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        deletedAt: row.updatedAt,
        parentName: row.parentId === 0 ? null : (names.get(row.parentId) ?? null),
      }))
    );
  }

  if (route === "/api/v1/dashboard/trend") {
    if (method !== "GET") return methodNotAllowed();
    await authenticate(request, env, "dashBoard:list");
    const windows = trendWindows();
    const counts = await Promise.all(
      windows.map((window) =>
        client.operationLog.count({
          where: { category: "operation", createdAt: { gte: window.start, lt: window.end } },
        })
      )
    );
    return ok({ points: windows.map((window, index) => ({ date: window.date, count: counts[index] || 0 })) });
  }

  if (route === "/api/v1/notification/list") {
    if (method !== "GET") return methodNotAllowed();
    const payload = await authenticate(request, env);
    const page = readInt(url, "page", 1, 1, Number.MAX_SAFE_INTEGER);
    const pageSize = readInt(url, "pageSize", 10, 1, 100);
    const isRead = readOptionalInt(url, "isRead", 0, 1);
    const category = readOptionalText(url, "category", 30);
    const type = readOptionalText(url, "type", 30);
    const where: Record<string, unknown> = { userId: payload.userId };
    if (isRead !== undefined) where.isRead = isRead;
    if (category) where.category = category;
    if (type) where.type = type;

    const [total, rows] = await Promise.all([
      client.notification.count({ where }),
      client.notification.findMany({ where, orderBy: { id: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return ok({ list: rows.map(notificationDto), total, page, pageSize });
  }

  if (route === "/api/v1/notification/unread-count") {
    if (method !== "GET") return methodNotAllowed();
    const payload = await authenticate(request, env);
    const count = await client.notification.count({ where: { userId: payload.userId, isRead: 0 } });
    return ok({ count });
  }

  if (route === "/api/v1/notification/read-all") {
    if (method !== "POST") return methodNotAllowed();
    const payload = await authenticate(request, env);
    await client.notification.updateMany({
      where: { userId: payload.userId, isRead: 0 },
      data: { isRead: 1, readAt: new Date() },
    });
    return ok(null);
  }

  const notificationId = parsePathNumber(route, /^\/api\/v1\/notification\/read\/(\d+)$/, "id");
  if (notificationId !== null) {
    if (method !== "POST") return methodNotAllowed();
    const payload = await authenticate(request, env);
    await client.notification.updateMany({
      where: { id: notificationId, userId: payload.userId, isRead: 0 },
      data: { isRead: 1, readAt: new Date() },
    });
    return ok(null);
  }

  return null;
}
