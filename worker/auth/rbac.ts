/**
 * 边缘侧 RBAC 聚合。
 *
 * 只读现有 user_roles / roles / menus 数据，不修改授权关系；
 * 登录和 profile 都复用这里，保证和 Node 侧返回结构一致。
 */

import type { PrismaClient } from "../.generated/client";

const ROLE_LEVEL: Record<string, number> = {
  superAdmin: 100,
  admin: 50,
  operator: 20,
  viewer: 10,
};

export type EdgeRoleBrief = {
  id: number;
  code: string;
  name: string;
  description: string | null;
};

export type EdgeMenuNode = {
  id: number;
  parentId: number;
  name: string;
  type: string;
  path: string;
  component: string;
  icon: string;
  menu_group: string;
  permission: string;
  sort: number;
  status: number;
  visible: number;
  children: EdgeMenuNode[];
};

type FlatMenu = {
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

function toMenuNode(menu: FlatMenu): EdgeMenuNode {
  return {
    id: menu.id,
    parentId: menu.parentId,
    name: menu.name,
    type: menu.type,
    path: menu.path ?? "",
    component: menu.component ?? "",
    icon: menu.icon ?? "",
    menu_group: menu.group ?? "",
    permission: menu.permission ?? "",
    sort: menu.sort,
    status: menu.status,
    visible: menu.visible,
    children: [],
  };
}

function buildMenuTree(menus: FlatMenu[]): EdgeMenuNode[] {
  const nodeMap = new Map<number, EdgeMenuNode>();
  for (const menu of menus) nodeMap.set(menu.id, toMenuNode(menu));

  const roots: EdgeMenuNode[] = [];
  for (const node of nodeMap.values()) {
    const parent = nodeMap.get(node.parentId);
    if (node.parentId === 0 || !parent) roots.push(node);
    else parent.children.push(node);
  }

  const sortTree = (nodes: EdgeMenuNode[]): void => {
    nodes.sort((left, right) => left.sort - right.sort || left.id - right.id);
    for (const node of nodes) sortTree(node.children);
  };
  sortTree(roots);
  return roots;
}

function collectWithAncestors(menuIds: Set<number>, allMenus: FlatMenu[]): FlatMenu[] {
  const byId = new Map(allMenus.map((menu) => [menu.id, menu]));
  const picked = new Set(menuIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of Array.from(picked)) {
      const menu = byId.get(id);
      if (menu && menu.parentId !== 0 && !picked.has(menu.parentId)) {
        picked.add(menu.parentId);
        changed = true;
      }
    }
  }
  return allMenus.filter((menu) => picked.has(menu.id));
}

export async function loadEdgeRbac(
  client: PrismaClient,
  userId: number
): Promise<{ role: string | null; roles: EdgeRoleBrief[]; permissions: string[]; menus: EdgeMenuNode[] }> {
  const userRoles = await client.userRole.findMany({
    where: { userId, role: { status: 1 } },
    include: { role: { include: { menus: { include: { menu: true } } } } },
  });

  const permissionSet = new Set<string>();
  const roleMap = new Map<number, EdgeRoleBrief>();
  const boundMenuIds = new Set<number>();

  for (const userRole of userRoles) {
    const role = userRole.role;
    if (!roleMap.has(role.id)) {
      roleMap.set(role.id, {
        id: role.id,
        code: role.code,
        name: role.name,
        description: role.description ?? null,
      });
    }
    for (const roleMenu of role.menus) {
      boundMenuIds.add(roleMenu.menuId);
      if (roleMenu.menu.permission && roleMenu.menu.status === 1 && roleMenu.menu.isDeleted === 0) {
        permissionSet.add(roleMenu.menu.permission);
      }
    }
  }

  const roles = Array.from(roleMap.values()).sort((left, right) => {
    const levelDiff = (ROLE_LEVEL[right.code] ?? 0) - (ROLE_LEVEL[left.code] ?? 0);
    return levelDiff !== 0 ? levelDiff : left.id - right.id;
  });

  if (boundMenuIds.size === 0) {
    return { role: roles.length > 0 ? roles[0].code : null, roles, permissions: Array.from(permissionSet), menus: [] };
  }

  const allMenus = (await client.menu.findMany({
    where: { isDeleted: 0, status: 1, type: { in: ["DIR", "MENU"] } },
    orderBy: { sort: "asc" },
  })) as FlatMenu[];

  const visibleMenus = collectWithAncestors(boundMenuIds, allMenus).filter((menu) => menu.visible === 1);

  return {
    role: roles.length > 0 ? roles[0].code : null,
    roles,
    permissions: Array.from(permissionSet),
    menus: buildMenuTree(visibleMenus),
  };
}
