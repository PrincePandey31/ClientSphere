import { prisma } from "../../config/database.js";
import { hashPassword, verifyPassword } from "./password.js";
import { hashToken, newRefreshToken, sessionLifetime, signAccess, verifyAccess } from "./tokens.js";
import type { Actor } from "./policy.js";
import type { UserRole } from "../../generated/prisma/client.js";

export class AuthError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const denied = () => new AuthError(401, "Invalid or expired credentials");
const userSelect = { id: true, organizationId: true, email: true, name: true, role: true } as const;

export async function login(input: { organization: string; email: string; password: string }, requestId: string) {
  const user = await prisma.user.findFirst({ where: { emailNormalized: input.email.trim().toLowerCase(), isActive: true, organization: { slug: input.organization, isActive: true } } });
  if (!(await verifyPassword(input.password, user?.passwordHash ?? null)) || !user) throw denied();
  const refreshToken = newRefreshToken();
  const session = await prisma.$transaction(async tx => {
    const session = await tx.authSession.create({ data: { organizationId: user.organizationId, userId: user.id, expiresAt: new Date(Date.now() + sessionLifetime), tokens: { create: { tokenHash: hashToken(refreshToken) } } } });
    await tx.auditLog.create({ data: { organizationId: user.organizationId, actorId: user.id, entityType: "AuthSession", entityId: session.id, action: "LOGIN", requestId } });
    return session;
  });
  return { accessToken: await signAccess(user.id, user.organizationId, session.id), refreshToken, expiresIn: 900, user: { id: user.id, organizationId: user.organizationId, email: user.email, name: user.name, role: user.role } };
}

export async function refresh(token: string, requestId: string) {
  const nextToken = newRefreshToken();
  const result = await prisma.$transaction(async tx => {
    const credential = await tx.refreshCredential.findUnique({ where: { tokenHash: hashToken(token) }, include: { session: { include: { user: { include: { organization: true } } } } } });
    if (!credential) return null;
    const session = credential.session;
    const now = new Date();
    if (session.revokedAt || session.expiresAt <= now || !session.user.isActive || !session.user.organization.isActive) return null;
    const updated = await tx.refreshCredential.updateMany({ where: { id: credential.id, usedAt: null }, data: { usedAt: now } });
    if (updated.count !== 1) {
      await tx.authSession.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: now } });
      await tx.auditLog.create({ data: { organizationId: session.organizationId, actorId: session.userId, entityType: "AuthSession", entityId: session.id, action: "REFRESH_REUSE_REVOKED", requestId } });
      return null;
    }
    await tx.refreshCredential.create({ data: { sessionId: session.id, tokenHash: hashToken(nextToken) } });
    return session;
  });
  if (!result) throw denied();
  return { accessToken: await signAccess(result.userId, result.organizationId, result.id), refreshToken: nextToken, expiresIn: 900 };
}

export async function authenticate(token: string): Promise<{ actor: Actor; sessionId: string }> {
  let claims;
  try { claims = await verifyAccess(token); } catch { throw denied(); }
  const session = await prisma.authSession.findFirst({ where: { id: claims.sid, organizationId: claims.org, userId: claims.sub, revokedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true, organization: { isActive: true } } }, include: { user: { include: { teamMemberships: { select: { teamId: true } } } } } });
  if (!session) throw denied();
  const user = session.user;
  return { actor: { id: user.id, organizationId: user.organizationId, role: user.role, teamIds: user.teamMemberships.map(m => m.teamId) }, sessionId: session.id };
}

export async function logout(actor: Actor, sessionId: string, requestId: string) {
  await prisma.$transaction(async tx => {
    const changed = await tx.authSession.updateMany({ where: { id: sessionId, organizationId: actor.organizationId, userId: actor.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (changed.count) await tx.auditLog.create({ data: { organizationId: actor.organizationId, actorId: actor.id, entityType: "AuthSession", entityId: sessionId, action: "LOGOUT", requestId } });
  });
}

export async function registerUser(actor: Actor, input: { email: string; name: string; password: string; role: UserRole }, requestId: string) {
  if (actor.role !== "CRM_ADMIN") throw new AuthError(403, "Administrator access required");
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  try {
    return await prisma.$transaction(async tx => {
      const user = await tx.user.create({ data: { organizationId: actor.organizationId, email, emailNormalized: email, name: input.name, role: input.role, passwordHash }, select: userSelect });
      await tx.auditLog.create({ data: { organizationId: actor.organizationId, actorId: actor.id, entityType: "User", entityId: user.id, action: "USER_CREATED", requestId } });
      return user;
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw new AuthError(409, "Email already exists in this organization");
    throw err;
  }
}
