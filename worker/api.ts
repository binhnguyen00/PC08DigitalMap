import { getEditorEmail } from "./access";
import { EDITABLE_KEY, HISTORY_PREFIX, type Env } from "./env";

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const CONTENT_TYPE = "application/json; charset=utf-8";

export function normalizeEtag(value: string): string {
  return value.trim().replace(/^W\//, "").replace(/^"|"$/g, "");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": CONTENT_TYPE, "cache-control": "no-store" },
  });
}

const fail = (status: number, error: string) => json({ error }, status);

async function saveData(request: Request, url: URL, env: Env, email: string): Promise<Response> {
  if (request.headers.get("Origin") !== url.origin) return fail(403, "Forbidden");
  if (url.pathname !== `/api/data/${EDITABLE_KEY}`) return fail(404, "Not Found");

  const ifMatch = request.headers.get("If-Match");
  if (!ifMatch) return fail(428, "If-Match required");
  const expectedEtag = normalizeEtag(ifMatch);

  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) return fail(413, "Payload Too Large");
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) return fail(413, "Payload Too Large");

  const current = await env.DATA_BUCKET.get(EDITABLE_KEY);
  if (!current || current.etag !== expectedEtag) return fail(412, "Data changed");

  const savedAt = new Date().toISOString();
  await env.DATA_BUCKET.put(
    `${HISTORY_PREFIX}${EDITABLE_KEY}/${savedAt}__${current.etag}.geojson`,
    await current.arrayBuffer(),
    { httpMetadata: { contentType: CONTENT_TYPE }, customMetadata: { email, savedAt } }
  );

  const saved = await env.DATA_BUCKET.put(EDITABLE_KEY, body, {
    onlyIf: { etagMatches: expectedEtag },
    httpMetadata: { contentType: CONTENT_TYPE },
    customMetadata: { email, savedAt },
  });
  return saved ? json({ etag: saved.etag }) : fail(412, "Data changed");
}

export async function handleApi(request: Request, env: Env, getEmail = getEditorEmail): Promise<Response> {
  const url = new URL(request.url);
  try {
    const email = await getEmail(request, env);
    if (!email) return fail(401, "Unauthorized");

    if (request.method === "PUT" && url.pathname.startsWith("/api/data/")) return await saveData(request, url, env, email);

    if (request.method === "GET" && url.pathname === "/api/me") return json({ email });

    if (request.method === "GET" && url.pathname === "/api/login") {
      const returnTo = url.searchParams.get("returnTo") ?? "";
      const location = /^\/(?!\/)[\w/-]*$/.test(returnTo) ? returnTo : "/cameras";
      return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
    }

    return fail(404, "Not Found");
  } catch (error) {
    console.error("API request failed", error);
    return fail(500, "Internal Server Error");
  }
}
