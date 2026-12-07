import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

import type { Env } from "./env";

const remoteKeys = new Map<string, JWTVerifyGetKey>();

export async function getEditorEmail(request: Request, env: Env, keys?: JWTVerifyGetKey): Promise<string | null> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;

  const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
  let issuerKeys = keys ?? remoteKeys.get(issuer);
  if (!issuerKeys) {
    issuerKeys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    remoteKeys.set(issuer, issuerKeys);
  }

  try {
    const { payload } = await jwtVerify(token, issuerKeys, { issuer, audience: env.ACCESS_AUD, algorithms: ["RS256"] });
    return typeof payload.email === "string" && payload.email ? payload.email : null;
  } catch {
    return null;
  }
}
