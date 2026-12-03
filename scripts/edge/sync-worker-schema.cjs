/**
 * 从主 schema 生成 Worker 专用的 MySQL Prisma schema。
 *
 * 唯一手写源仍是 prisma/schema.prisma。
 * 这里只做两件事：把 datasource 切成 mysql，并给 Worker 单独的输出目录。
 * 生成物放在 worker/.generated，不参与 git，也不影响 Node 侧的 Prisma Client。
 */

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const sourcePath = path.join(root, "prisma", "schema.prisma");
const targetDir = path.join(root, "worker", ".generated");
const targetPath = path.join(targetDir, "schema.prisma");

const source = fs.readFileSync(sourcePath, "utf8");

if (!/datasource\s+db\s*\{[\s\S]*?provider\s*=\s*"sqlite"[\s\S]*?\}/.test(source)) {
  throw new Error('prisma/schema.prisma 中未找到 datasource db provider = "sqlite"');
}

if (/@db\./.test(source)) {
  throw new Error("模型中出现 provider 专属 @db 类型，Worker schema 需要人工处理");
}

let schema = source.replace(
  /(datasource\s+db\s*\{[\s\S]*?provider\s*=\s*)"sqlite"/,
  '$1"mysql"'
);

schema = schema.replace(
  /generator\s+client\s*\{[\s\S]*?\}/,
  [
    "generator client {",
    '  provider   = "prisma-client-js"',
    '  output     = "./client"',
    '  engineType = "client"',
    "}",
  ].join("\n")
);

schema = schema.replace(
  /url\s*=\s*env\("DATABASE_URL"\)/,
  'url      = "mysql://build:build@127.0.0.1:3306/build"'
);

// Prisma 会把 schema 原文内联进客户端，注释里的关键词会污染依赖隔离检查。
schema = schema.replace(/(^|\s)\/\/[^\n]*/gm, "").replace(/\n{3,}/g, "\n\n");

const header = [
  "// ============================================================",
  "// 本文件由 scripts/edge/sync-worker-schema.cjs 生成，禁止手改。",
  "// 唯一手写源：prisma/schema.prisma",
  "// 生成命令：npm run worker:generate",
  "// ============================================================",
  "",
].join("\n");

fs.mkdirSync(targetDir, { recursive: true });
fs.writeFileSync(targetPath, header + schema, "utf8");
console.log(`[worker:generate] ${path.relative(root, targetPath)} 已生成`);
