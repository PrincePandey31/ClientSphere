import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { env } from "../../config/env.js";
import { z } from "zod";

const key = new TextEncoder().encode(env.JWT_SECRET);
const issuer = "clientsphere";
const audience = "clientsphere-api";
const claims = z.object({ sub: z.string().uuid(), org: z.string().uuid(), sid: z.string().uuid() });
export const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
export function newRefreshToken() {
  return randomBytes(32).toString("base64url");
}
export async function signAccess(userId: string, organizationId: string, sessionId: string) {
  return new SignJWT({ org: organizationId, sid: sessionId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(userId).setIssuer(issuer).setAudience(audience)
    .setIssuedAt().setExpirationTime("15m").sign(key);
}
export async function verifyAccess(token: string) {
  const { payload } = await jwtVerify(token, key, { issuer, audience, algorithms: ["HS256"], requiredClaims: ["exp", "iat", "sub", "org", "sid"] });
  return claims.parse(payload);
}
