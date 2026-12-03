/**
 * 边缘侧 JWT 与哈希工具。
 *
 * 正式 Node 服务使用 jsonwebtoken + node:crypto；Worker 运行在 Web 标准环境里，
 * 这里用 Web Crypto 实现同一套 HS256 令牌格式，保证两边签发的 access token
 * 可以被现有鉴权中间件识别。
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type EdgeTokenPayload = {
  userId: number;
  username: string;
  type: "access" | "refresh";
  v: number;
  isSuper: number;
  sid?: number;
  jti: string;
  iat: number;
  exp: number;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function stringToBase64Url(value: string): string {
  return bytesToBase64Url(encoder.encode(value));
}

function base64UrlToString(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  return decoder.decode(Uint8Array.from(atob(padded + padding), (char) => char.charCodeAt(0)));
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export function durationToMs(value: string | undefined, fallback: string): number {
  const match = (value || fallback).match(/^(\d+)\s*(s|m|h|d)?$/i);
  if (!match) return durationToMs(fallback, "7d");
  const unitMs: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return Number(match[1]) * unitMs[(match[2] || "s").toLowerCase()];
}

export async function signEdgeToken(
  payload: Omit<EdgeTokenPayload, "iat" | "exp" | "jti">,
  secret: string,
  durationMs: number
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: EdgeTokenPayload = {
    ...payload,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + Math.floor(durationMs / 1000),
  };
  const unsigned = `${stringToBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${stringToBase64Url(JSON.stringify(fullPayload))}`;
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(unsigned));
  return `${unsigned}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

export async function verifyEdgeToken(token: string, secret: string): Promise<EdgeTokenPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const header = JSON.parse(base64UrlToString(parts[0])) as { alg?: string };
    if (header.alg !== "HS256") return null;

    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      Uint8Array.from(
        atob(parts[2].replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(parts[2].length / 4) * 4, "=")),
        (char) => char.charCodeAt(0)
      ),
      encoder.encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;

    const payload = JSON.parse(base64UrlToString(parts[1])) as EdgeTokenPayload;
    if (!payload || typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function hashEdgeToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 定长比较，避免按字符提前返回带来的时间差 */
export function constantTimeEqual(left: string, right: string): boolean {
  const max = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let index = 0; index < max; index += 1) {
    diff |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return diff === 0;
}
