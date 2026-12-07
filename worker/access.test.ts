import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";

import { getEditorEmail } from "./access";

const env = { ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com", ACCESS_AUD: "audience" } as any;
let keys: any;
let privateKey: any;
let otherKey: any;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair("RS256")).privateKey;
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), alg: "RS256" }] });
});

const sign = (options: { key?: any; audience?: string; issuer?: string; expiresAt?: number } = {}) =>
  new SignJWT({ email: "editor@example.com" })
    .setProtectedHeader({ alg: "RS256" })
    .setAudience(options.audience ?? "audience")
    .setIssuer(options.issuer ?? "https://team.cloudflareaccess.com")
    .setExpirationTime(options.expiresAt ?? Math.floor(Date.now() / 1000) + 60)
    .sign(options.key ?? privateKey);

const request = (token?: string) =>
  new Request("https://map.test/api/me", { headers: token ? { "Cf-Access-Jwt-Assertion": token } : {} });

describe("getEditorEmail", () => {
  it("returns the email of a valid token", async () => {
    expect(await getEditorEmail(request(await sign()), env, keys)).toBe("editor@example.com");
  });

  it("rejects a wrong signature", async () => {
    expect(await getEditorEmail(request(await sign({ key: otherKey })), env, keys)).toBeNull();
  });

  it("rejects a wrong audience", async () => {
    expect(await getEditorEmail(request(await sign({ audience: "other" })), env, keys)).toBeNull();
  });

  it("rejects a wrong issuer", async () => {
    expect(await getEditorEmail(request(await sign({ issuer: "https://evil.test" })), env, keys)).toBeNull();
  });

  it("rejects an expired token", async () => {
    expect(await getEditorEmail(request(await sign({ expiresAt: 1000 })), env, keys)).toBeNull();
  });

  it("rejects a missing token", async () => {
    expect(await getEditorEmail(request(), env, keys)).toBeNull();
  });

  it.each(["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"])("rejects everything when %s is not configured", async (name) => {
    expect(await getEditorEmail(request(await sign()), { ...env, [name]: undefined }, keys)).toBeNull();
  });
});
