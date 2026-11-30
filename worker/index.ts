// Cloudflare Worker: phục vụ /data/* từ R2, phần còn lại trả về static assets (SPA).

interface R2ObjectBody {
  body: ReadableStream;
  httpEtag: string;
  writeHttpMetadata(headers: Headers): void;
}

interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

declare const caches: { default: Cache };

interface Env {
  DATA_BUCKET: R2Bucket;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const ALLOWED_EXT = /\.(geo)?json$/i;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (!url.pathname.startsWith("/data/")) {
      return env.ASSETS.fetch(request);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const key = decodeURIComponent(url.pathname.slice("/data/".length));
    if (!key || key.includes("..") || !ALLOWED_EXT.test(key)) {
      return new Response("Not Found", { status: 404 });
    }

    // Cache ở edge Cloudflare (bỏ query string để ?t=... không phá cache).
    const cacheKey = new Request(`${url.origin}${url.pathname}`, { method: "GET" });
    const cached = await caches.default.match(cacheKey);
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
    headers.set("cache-control", "public, max-age=300");

    if (request.headers.get("if-none-match") === object.httpEtag) {
      return new Response(null, { status: 304, headers });
    }

    const response = new Response(object.body, { headers });
    ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return request.method === "HEAD" ? new Response(null, { headers }) : response;
  },
};
