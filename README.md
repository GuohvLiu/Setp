# Setp 后端模板

> Express + TypeScript + Prisma 后端 Server 框架模板，开箱即用的完整工程化模板。

文档：[贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [变更记录](CHANGELOG.md) · [接口契约](#接口契约)

[![CI](https://github.com/GuohvLiu/Setp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/GuohvLiu/Setp/actions/workflows/ci.yml)[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)[![Node](https://img.shields.io/badge/node-%3E%3D20.19-339933)](package.json)

## 使用模板

如果要基于本模板开始一个新项目，推荐用 GitHub 的模板流程，而不是直接 fork。

1. 在仓库页面点 **Use this template / 使用此模板** → **Create a new repository / 创建新仓库**。
2. 把新仓库克隆到本地: `git clone https://github.com/<your-account>/<your-repo>.git`
3. 先按 “快速开始” 的 SQLite 方式跑通，再按需切换到 MySQL。
4. 修改 `package.json` 的 `name`、`description`，以及 README 标题和仓库地址。
5. 正式部署前替换模板默认密码，见[模板密码](#模板密码)。
6. 保留 `LICENSE` 中的 MIT 许可与版权声明；修改或再分发时按 MIT 要求保留原声明。

> 只想学习或评估模板时，可以直接 clone 本仓库；要开始自己的项目时，再用 **Use this template**。

## 运行模式

`RUNMODE` 用来区分正式服务和边缘测试环境，默认值为 `node`，现有启动方式不需要改动。

- `RUNMODE=node`：正式 Node 服务，加载现有 Express 应用、Prisma 和全部业务模块。
- `RUNMODE=mocks`：仅供 `worker/` 目录下的边缘测试 Worker 使用；`node dist/app.js` 会直接拒绝启动，避免测试模式误入正式服务。

Worker 只支持 MySQL，不把 SQLite 放进 Workers。当前提供 `/live`、`/ready` 两个探针，以及固定测试账号的登录、profile、refresh、logout；`/live` 不碰数据库，`/ready` 通过 TiDB Cloud 适配器执行 `SELECT 1`，未配置 `DATABASE_URL` 时返回 `503 DATABASE_NOT_CONFIGURED`。业务路由仍只由 Node 正式服务提供，Worker 不是正式后端。

Worker 使用独立的 Prisma schema 产物，生成在 `worker/.generated/`，不会覆盖 Node 侧正在使用的 Prisma Client。模型仍然只维护 `prisma/schema.prisma` 一份。

本地验证：

```bash
npm run worker:check
npm run worker:build
npm run worker:dev -- --port 8787
# http://localhost:8787/live
# http://localhost:8787/ready （需要 worker/.dev.vars 里的 DATABASE_URL）
```

本地把 TiDB Cloud Starter 连接串放进 `worker/.dev.vars`（该文件不提交）：

```dotenv
DATABASE_URL="mysql://<user>:<password>@<host>:4000/<database>?sslaccept=strict"
```

部署前写入 Cloudflare secret，不要把连接串和密钥放进 `wrangler.toml`：

```bash
npx wrangler secret put DATABASE_URL --config worker/wrangler.toml
npx wrangler secret put JWT_SECRET --config worker/wrangler.toml
npm run worker:deploy
```

数据库迁移和 seed 仍在本地或 CI 用 Node/TCP 执行，Worker 运行时不跑迁移。

### 边缘测试账号（仅 RUNMODE=mocks）

Worker 的认证闭环只认下面两个固定账号，账号落在独立测试库 `setp_edge`，不进入 Node 正式 seed。首次使用或重建测试库后执行：

```bash
node scripts/edge/seed-edge-users.cjs
```

| 用户名 | 密码 | 角色 | 权限 |
| --- | --- | --- | --- |
| `edgeAdmin` | `EdgeAdmin@2026` | `admin` | 28 项 |
| `edgeSuperAdmin` | `EdgeSuper@2026` | `superAdmin` | 65 项 |

`edgeSuperAdmin` 额外受 `EDGE_ALLOW_SUPER` 控制，`worker/wrangler.toml` 默认已设为 `true`；把它改成 `false` 后，超级测试账号会被拒绝登录。`/api/v1/auth/login` 只校验账号和密码，不校验图形验证码；`/api/v1/captcha` 返回固定验证码 `1234`，供前端联调。

这两个账号只用于 `setp_edge` 测试库，不要复用正式环境的管理员密码，也不要把测试库指向正式数据。

### 边缘只读接口（仅 RUNMODE=mocks）

Worker 目前只注册查询类接口，新增、修改、删除仍走 Node 正式服务：

| 接口 | 说明 |
| --- | --- |
| `GET /api/v1/config/public`、`GET /api/v1/config/all` | 公开配置、登录后配置 |
| `GET /api/v1/dict/type/{typeCode}`、`GET /api/v1/dict/all` | 字典项、全部字典 |
| `GET /api/v1/dict/admin/types`、`GET /api/v1/dict/admin/data` | 管理端字典分页 |
| `GET /api/v1/user/list`、`GET /api/v1/user/{id}` | 用户列表、详情 |
| `GET /api/v1/role/list`、`GET /api/v1/role/{id}` | 角色列表、详情 |
| `GET /api/v1/menu/tree`、`GET /api/v1/menu/list`、`GET /api/v1/menu/deleted` | 当前菜单树、全量菜单、回收站 |
| `GET /api/v1/dashboard/trend` | 近七日操作趋势 |
| `GET /api/v1/notification/list`、`GET /api/v1/notification/unread-count` | 通知列表、未读数 |
| `POST /api/v1/notification/read/{id}`、`POST /api/v1/notification/read-all` | 标记已读 |

`help`、`mail`、`upload`、`PDF`、`opsTask` 和完整健康检查没有注册，访问时统一返回 404。

### 运行时限制

Worker 通过 Prisma WASM 访问 TiDB，Prisma 首次查询和冷 isolate 会出现 40–190ms 的 CPU 尖峰，免费版单请求 10ms 的限制不满足。这个测试 Worker 需要 Workers Paid，或把数据库查询移回 Node；静态资源、探针和轻量登录请求通常低于 1ms。

## 快速开始

> 环境要求：Node.js >= 20.19.0，推荐 Node 24 LTS；安装依赖与运行服务必须使用同一个 Node 版本，否则 `better-sqlite3` 会报 `NODE_MODULE_VERSION` 不匹配。SQLite 方式无需额外数据库，MySQL 方式需要 MySQL 8.0+ 或 MariaDB 10.6+。

**方式一：SQLite 零配置（推荐首次体验）**

适合第一次运行、只想先看接口和后台能力的情况，不需要安装 MySQL。

```bash
npm install
npm ci
npm run db:rebuild   # 没有 .env 时自动按 SQLite 生成
npm start
# API: http://localhost:3000
# Swagger: http://localhost:3000/api-docs（NODE_ENV=production 时关闭）
```

默认管理员 `admin / 123456`，超级管理员 `superAdmin / superAdmin123456@`；正式部署前必须通过 `.env` 或 Compose 环境变量替换。

> 迁移或复制项目时只复制源码与 `package*.json`，不要复制 `node_modules`。Windows 下旧目录里的锁定文件会让 `npm ci` 清理阶段报 `EPERM`；到新目录后重新执行 `npm ci` 即可。
>
> `better-sqlite3` 安装失败时先确认预编译包下载，不要直接让 node-gyp 源码编译；镜像配置见下方“better-sqlite3 预编译包”。

**方式二：本机 MySQL**

```bash
cp .env.example .env       # macOS / Linux
# Windows PowerShell: Copy-Item .env.example .env
# 修改 DATABASE_URL 为实际 MySQL 地址，并提前建空库
npm ci
npm start                  # init → db:prepare → 生产构建 → node dist/app.js
# API: http://localhost:3000
# Swagger: http://localhost:3000/api-docs（NODE_ENV=production 时关闭）
```

**方式三：Docker Compose**

Compose 需要 `MYSQL_ROOT_PASSWORD`、`MYSQL_PASSWORD`、`JWT_SECRET`、`CONFIG_SECRET_KEY`、管理员密码等变量；Docker 使用 `.env.docker`（已被 `.gitignore` 忽略），首次使用从 `.env.example` 复制并替换占位值。

`better-sqlite3` 在 Alpine 上无预编译包时会回退源码编译。默认从 `nodejs.org` 下载 Node 头文件；国内网络可在 `.env.docker` 增加 `NODE_DIST_URL=https://npmmirror.com/mirrors/node`，Compose 会把它作为构建参数传入。

```bash
cp .env.example .env.docker   # 只改 Docker 必填项：MYSQL_*、JWT_SECRET、CONFIG_SECRET_KEY、ADMIN_*
docker compose --env-file .env.docker up -d --build
curl -fsS http://localhost:3000/ready
```

一键切库只改 `DB_TYPE` 与 `DATABASE_URL` 两项，不改 schema、不改迁移目录、不改代码。

> 首次运行没有 `.env` 时，`npm run db:rebuild` 会自动按 SQLite 零配置生成；需要 MySQL 时，先从 `.env.example` 复制 `.env` 并配置 `DATABASE_URL`，再执行重建。

### sqlite3

本机安装时，请确保安装依赖与启动服务使用同一个 Node 版本；Node 20 / 22 / 24 会下载对应 ABI 的 `better-sqlite3` 预编译包，不需要本机安装 Visual Studio C++。

如果 `npm ci` 卡在 `better-sqlite3`，日志出现 `prebuild-install warn install aborted`，说明 GitHub Releases 的预编译包没有下载下来，随后回退到 `node-gyp` 源码编译；本机没有 Visual Studio 的“使用 C++ 的桌面开发”工作负载时会直接失败。

国内网络建议把镜像写进用户环境变量。npm 10 / 11 不接受未知配置项，`npm config set better_sqlite3_binary_host` 会报 `not a valid npm option`，所以不要写进项目 `.npmrc`，也不要提交到仓库。

Windows PowerShell，写入当前用户（重开终端后生效）：

```powershell
[Environment]::SetEnvironmentVariable(
  'npm_config_better_sqlite3_binary_host',
  'https://registry.npmmirror.com/-/binary/better-sqlite3',
  'User'
)
```

确认并重新安装：

```powershell
[Environment]::GetEnvironmentVariable('npm_config_better_sqlite3_binary_host', 'User')
Remove-Item -Recurse -Force node_modules
npm ci
```

macOS / Linux 写入 `~/.zshrc` 或 `~/.bashrc`：

```bash
export npm_config_better_sqlite3_binary_host=https://registry.npmmirror.com/-/binary/better-sqlite3
```

重新打开终端后执行 `npm ci`。海外网络可以直接 `npm ci`，默认从 GitHub Release 下载；只有预编译包和镜像都不可用时，才需要安装 Visual Studio Build Tools 和 Python 3.12 后走源码编译。

## 数据内容

Setp 后端匹配 V3TM 前端，数据库内字段采用国际化配置字段，在实际使用时，需要修改种子数据内容。

## 工程命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` / `npm start` | 开发监听 / 生产构建后启动（`start` 会先执行 init、db:prepare、build） |
| `npm run build` / `start:prod` | tsc 生产构建（含别名重写）/ 运行 `dist/app.js` |
| `npm run test:unit` | Vitest + Supertest 进程内 HTTP 测试（不含覆盖率） |
| `npm run test:ci` | 契约 + RBAC + 运维自检 + 覆盖率（CI 使用） |
| `npm run test:coverage` | 生成覆盖率报告（`coverage/`），低于门槛直接失败 |
| `npm run db:prepare` | 生成 Client → 应用主库迁移与 help.db 迁移 → 空库自动灌种子 |
| `npm run config:seal` | 把历史明文敏感配置补加密为 `enc:v1:`（需配置 `CONFIG_SECRET_KEY`，可重复执行） |
| `npm run help:index` | 重建帮助中心全文索引（先执行 help.db 迁移） |
| `npm run db:drift` | 对比真实库与当前 `DB_TYPE` 的 schema，存在漂移时退出 1 |
| `npm run backup` | 备份主库 + `data/help.db` + `data/help` 为 bundle 目录，按 `BACKUP_KEEP` 保留份数 |
| `npm run restore -- --file <备份> --yes` | 恢复主库与帮助中心；SQLite 覆盖前自动留 `.before-restore` 副本 |
| `npm run test:api` | 启动服务后的 57 项全量 HTTP 冒烟 |
| `npm run check` | `typecheck` + `lint` + `format:check` + 响应结构 + 锁文件官方源 |
| `npm run contract:export` / `contract:check` | 导出 / 校验 OpenAPI、错误码与手写路由快照 |
| `npm run gen:module -- <name>` | 生成 controller/service/model/schema + service 单测骨架 |

完整命令见上表；接口契约见下方“接口契约”；贡献流程与安全策略见 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`SECURITY.md`](SECURITY.md)；文档索引见 [`docs/README.md`](docs/README.md)。

## 增强能力

| 领域 | 能力 | 状态 |
| --- | --- | --- |
| 认证与账号 | Access + Refresh 双令牌、会话表校验、**Refresh 一次性轮换 + 重放吊销全部会话**、登出吊销全部会话、重置密码后 `tokenVersion+1` | 已实测 |
| 账号安全 | 密码 8–32 位且至少 3 类字符、注册审批、`mustChangePassword` 强制改密门禁、登录失败锁定、忘记密码 | 已实测 |
| RBAC | 用户-角色-菜单/按钮五表模型、65 项菜单种子、角色层级、菜单软删/恢复、隐藏超级管理员账号、越权统一 403 + `10104` | 已实测 |
| 配置中心 | `system` / `super` 双域读写、46 项运行参数、`editable` / `sensitive` / `envKey`、敏感值 AES-256-GCM、批量保存 | 已实测 |
| 通知与邮件 | 站内通知与已读状态、邮件模板、SMTP 发送、IMAP 收件、发送日志、测试发信、忘记密码邮件 | 已落地，真实邮箱待联调 |
| 帮助中心 | 多语言文档空间、文档位管理、Markdown / PDF 正文、原文件读取、全文索引与重建、manifest 清单 | 已落地，管理端 HTTP 已实测 |
| 运维与观测 | `/live` 与 `/ready` 分离、健康检查、运行指标、会话中心、操作日志、日志轮转、会话清理 / 索引重建 / 数据库 bundle 备份 / `reseed` | 已落地，备份逻辑有单元用例覆盖 |
| 看板 | `GET /api/v1/dashboard/trend` 固定 7 天操作趋势，空日补 0，权限码 `dashBoard:list` | 已实测 |
| API 契约 | 78 个 TSOA 端点 + 25 条手写路由独立快照、统一响应与 `requestId`、93 条错误码、OpenAPI / 错误码漂移校验 | 已实测 |
| 工程化 | 一键双库切换、双库基线迁移、`createApp()` 零副作用、ESLint controller 禁触库、`withTransaction()`、模块生成器自带测试骨架、锁文件官方源校验 | 已实测 |
| 交付与治理 | 三种启动方式、`docs/` 文档目录、MIT LICENSE、CONTRIBUTING、SECURITY、CHANGELOG、CODE_OF_CONDUCT、Dependabot、CodeQL、三库 CI 矩阵、Node 20 / 24 兼容矩阵 | 配置已就绪；实际结果以 CI 运行记录为准 |

## 质量检查

提交前至少执行 `npm run check` 与 `npm run contract:check`；涉及数据库、认证或接口的改动，再执行对应测试。

CI 配置见 `.github/workflows/ci.yml`，运行结果以 Actions 记录为准。

## 已知限制

- Docker Compose 的使用方式见“快速开始”；CI 包含独立的 Docker 镜像构建、容器启动、`/ready` 与 `db:drift` job，实际结果以 Actions 运行记录为准。
- SMTP / IMAP 与 PDF 解析依赖真实邮箱和文档环境，模板完成接口与配置验证，生产接入前需按实际环境回归。
- 覆盖率门槛已写入 `vitest.config.mts`（行/语句/函数 ≥70%，分支 ≥60%）；未达标时 `test:coverage` 直接失败。
- 存量库升级前请先备份，再按 `prisma/migrations` 的顺序执行迁移。

## 接口契约

| 文件 | 内容 |
| --- | --- |
| [`docs/api/openapi.json`](docs/api/openapi.json) | TSOA 生成的 OpenAPI 快照 |
| [`docs/api/manual-routes.json`](docs/api/manual-routes.json) | 手写路由快照 |

两个快照由 `npm run contract:check` 校验；接口变更后执行 `npm run contract:export` 更新。

## 模板密码

本模板为了开箱即用，保留固定默认口令；这些值只用于模板初始化和本地联调，不是生产安全配置。正式项目必须替换后再部署。

| 账号/场景 | 默认值 | 代码/配置位置 | 说明 |
| --- | --- | --- | --- |
| 管理员账号 | `admin / 123456` | `.env` 的 `ADMIN_USERNAME` / `ADMIN_PASSWORD`，默认值见 `src/constants/password.ts` | seed 初始化管理员 |
| 超级管理员 | `superAdmin / superAdmin123456@` | `.env` 的 `SUPER_ADMIN_PASSWORD`，默认值见 `src/constants/password.ts` | seed 初始化隐藏账号 |
| 管理员重置用户密码 | `123456` | `.env` 的 `ADMIN_RESET_PASSWORD`，默认值见 `src/constants/password.ts` | 重置后 `mustChangePassword=1`，首次登录强制改密 |

- 模板阶段允许在常量、`.env.example` 和本文档中保留明文；数据库只保存 bcrypt 哈希。
- 正式项目至少修改 `ADMIN_USERNAME`、`ADMIN_PASSWORD`、`SUPER_ADMIN_PASSWORD`、`ADMIN_RESET_PASSWORD` 四项。
- 默认账号只在首次 seed 时创建；已有库重复执行 seed 不会覆盖已有账号的用户名和密码。
- 未修改默认口令直接上线，等同于公开后台入口；这是模板默认值，不是安全承诺。

## 许可证明

本项目使用 MIT License，详见 [LICENSE](LICENSE)。
