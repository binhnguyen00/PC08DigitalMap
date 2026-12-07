import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleApi } from "./api";
import worker from "./index";

const KEY = "Camera/cameras.geojson";
const ORIGIN = "https://map.test";

class FakeBucket {
  objects = new Map<string, { text: string; etag: string; options?: any }>();
  failBackup = false;
  changeAfterBackup = false;

  async get(key: string): Promise<any> {
    const object = this.objects.get(key);
    if (!object) return null;
    return {
      body: new Response(object.text).body,
      etag: object.etag,
      httpEtag: `"${object.etag}"`,
      writeHttpMetadata() {},
      arrayBuffer: () => new Response(object.text).arrayBuffer(),
    };
  }

  async put(key: string, value: any, options?: any): Promise<any> {
    if (key.startsWith("_history/") && this.failBackup) throw new Error("backup failed");
    const expected = options?.onlyIf?.etagMatches;
    if (expected !== undefined && this.objects.get(key)?.etag !== expected) return null;
    const text = await new Response(value).text();
    this.objects.set(key, { text, etag: "e2", options });
    if (key.startsWith("_history/") && this.changeAfterBackup) this.objects.set(KEY, { text: "other", etag: "e9" });
    return { etag: "e2", httpEtag: '"e2"' };
  }
}

let bucket: FakeBucket;
let env: any;
const loggedIn = async () => "editor@example.com";
const loggedOut = async () => null;

beforeEach(() => {
  bucket = new FakeBucket();
  bucket.objects.set(KEY, { text: "old", etag: "e1" });
  env = { DATA_BUCKET: bucket, ASSETS: { fetch: async () => new Response("spa") } };
});

afterEach(() => vi.unstubAllGlobals());

const put = (headers: Record<string, string | undefined> = {}, key = KEY, body: BodyInit = "new") => {
  const merged = { Origin: ORIGIN, "If-Match": '"e1"', ...headers };
  const defined = Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return new Request(`${ORIGIN}/api/data/${key}`, { method: "PUT", headers: defined, body });
};

const historyKeys = () => [...bucket.objects.keys()].filter((key) => key.startsWith("_history/"));
const expectUntouched = () => expect(bucket.objects.get(KEY)?.text).toBe("old");

describe("PUT /api/data", () => {
  it.each([
    ["not logged in", put(), loggedOut, 401],
    ["missing Origin", put({ Origin: undefined }), loggedIn, 403],
    ["foreign Origin", put({ Origin: "https://evil.test" }), loggedIn, 403],
    ["another file", put({}, "BenBai/benbai.geojson"), loggedIn, 404],
    ["malformed key", put({}, "%E0%A4%A"), loggedIn, 404],
    ["missing If-Match", put({ "If-Match": undefined }), loggedIn, 428],
    ["a body over 10 MB", put({}, KEY, new Uint8Array(10 * 1024 * 1024 + 1)), loggedIn, 413],
    ["a stale ETag", put({ "If-Match": '"e0"' }), loggedIn, 412],
  ])("rejects %s", async (_name, request, getEmail, status) => {
    const response = await handleApi(request, env, getEmail);
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expectUntouched();
    expect(historyKeys()).toEqual([]);
  });

  it("does not write when the backup fails", async () => {
    bucket.failBackup = true;
    expect((await handleApi(put(), env, loggedIn)).status).toBe(500);
    expectUntouched();
  });

  it("does not overwrite a change made during the save", async () => {
    bucket.changeAfterBackup = true;
    expect((await handleApi(put(), env, loggedIn)).status).toBe(412);
    expect(bucket.objects.get(KEY)?.text).toBe("other");
  });

  it("backs up then saves, accepting a weak ETag", async () => {
    const response = await handleApi(put({ "If-Match": 'W/"e1"' }), env, loggedIn);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ etag: "e2" });
    expect(bucket.objects.get(KEY)?.text).toBe("new");
    expect(historyKeys()).toHaveLength(1);
    expect(historyKeys()[0]).toMatch(/^_history\/Camera\/cameras\.geojson\/.+__e1\.geojson$/);
    const backup = bucket.objects.get(historyKeys()[0]);
    expect(backup?.text).toBe("old");
    expect(backup?.options.customMetadata.email).toBe("editor@example.com");
  });
});

describe("session", () => {
  const get = (path: string, getEmail: typeof loggedIn | typeof loggedOut) =>
    handleApi(new Request(`${ORIGIN}${path}`), env, getEmail);

  it("returns the editor email", async () => {
    expect(await (await get("/api/me", loggedIn)).json()).toEqual({ email: "editor@example.com" });
    expect((await get("/api/me", loggedOut)).status).toBe(401);
  });

  it.each([
    ["/cameras", "/cameras"],
    ["//evil.com", "/cameras"],
    ["/\\evil.com", "/cameras"],
    ["/\t/evil.com", "/cameras"],
    ["https://evil.com", "/cameras"],
  ])("login returns from %j to %s", async (returnTo, location) => {
    const response = await get(`/api/login?returnTo=${encodeURIComponent(returnTo)}`, loggedIn);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(location);
  });

  it("refuses login without a session", async () => {
    expect((await get("/api/login?returnTo=/cameras", loggedOut)).status).toBe(401);
  });
});

describe("worker routes", () => {
  const context = { waitUntil() {} };

  it("sends /api to the API", async () => {
    expect((await worker.fetch(new Request(`${ORIGIN}/api/me`), env, context)).status).toBe(401);
  });

  it.each(["_history/x.geojson", "%5Fhistory/x.geojson"])("hides %s", async (path) => {
    vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => {} } });
    bucket.objects.set("_history/x.geojson", { text: "secret", etag: "e1" });
    expect((await worker.fetch(new Request(`${ORIGIN}/data/${path}`), env, context)).status).toBe(404);
  });

  it("serves cameras without the edge cache", async () => {
    const match = vi.fn(async () => new Response("stale"));
    vi.stubGlobal("caches", { default: { match, put: vi.fn() } });
    const response = await worker.fetch(new Request(`${ORIGIN}/data/${KEY}`), env, context);
    expect(await response.text()).toBe("old");
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(match).not.toHaveBeenCalled();
  });
});
