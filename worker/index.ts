// Cloudflare Worker: phục vụ /data/* từ R2, phần còn lại trả về static assets (SPA).

import { handleApi } from "./api";
import { EDITABLE_KEY, HISTORY_PREFIX, type Env } from "./env";

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

declare const caches: { default: Cache };

const ALLOWED_EXT = /\.(geo)?json$/i;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env);
    }

    if (!url.pathname.startsWith("/data/")) {
      return env.ASSETS.fetch(request);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const key = decodeURIComponent(url.pathname.slice("/data/".length));
    if (!key || key.includes("..") || key.startsWith(HISTORY_PREFIX) || !ALLOWED_EXT.test(key)) {
      return new Response("Not Found", { status: 404 });
    }

    // Cache ở edge Cloudflare (bỏ query string để ?t=... không phá cache).
    const cacheKey = new Request(`${url.origin}${url.pathname}`, { method: "GET" });
    // File sửa được luôn đọc thẳng R2 để thấy ngay thay đổi.
    const isEditable = key === EDITABLE_KEY;
    const cached = isEditable ? undefined : await caches.default.match(cacheKey);
    if (cached) {
      const etag = cached.headers.get("etag");
      if (etag && request.headers.get("if-none-match") === etag) {
        return new Response(null, { status: 304, headers: cached.headers });
      }
      return request.method === "HEAD" ? new Response(null, { headers: cached.headers }) : cached;
    }

    const object = await env.DATA_BUCKET.get(key);
    if (!object) {
      return new Response("Not Found", { status: 404 });
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("content-type", "application/json; charset=utf-8");
    headers.set("cache-control", isEditable ? "no-cache" : "public, max-age=300");

    if (request.headers.get("if-none-match") === object.httpEtag) {
      return new Response(null, { status: 304, headers });
    }

    const response = new Response(object.body, { headers });
    if (!isEditable) ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return request.method === "HEAD" ? new Response(null, { headers }) : response;
  },
};
