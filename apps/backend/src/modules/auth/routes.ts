import { Router, type Request, type Response, type NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { authenticate, AuthError, login, logout, refresh, registerUser } from "./service.js";
import { canAccess, canViewAmount, type Actor } from "./policy.js";

export const authRoutes = Router();
export const securedRoutes = Router();
const limiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false, message: { success: false, message: "Too many requests" } });
const loginInput = z.object({ organization: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254), password: z.string().min(1).max(128) }).strict();
const registerInput = z.object({ email: z.string().trim().email().max(254), name: z.string().trim().min(1).max(150), password: z.string().min(12).max(128), role: z.enum(["CRM_ADMIN", "SALES_MANAGER", "SALES_REP", "MARKETING", "SUPPORT"]) }).strict();
const refreshInput = z.object({ refreshToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const uuid = z.string().uuid();
function requestId(res: Response) { return String(res.getHeader("X-Request-ID") ?? ""); }
function actor(res: Response): Actor { return res.locals.actor; }
function ok(res: Response, data: unknown, status = 200) { res.status(status).json({ success: true, data }); }
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token || token.length > 4096) throw new AuthError(401, "Authentication required");
  const result = await authenticate(token);
  res.locals.actor = result.actor;
  res.locals.sessionId = result.sessionId;
  next();
}
function noStore(_req: Request, res: Response, next: NextFunction) { res.setHeader("Cache-Control", "no-store"); next(); }
function errors(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (err instanceof AuthError) { res.status(err.status).json({ success: false, message: err.message }); return; }
  if (err instanceof z.ZodError) { res.status(400).json({ success: false, message: "Invalid input" }); return; }
  next(err);
}

authRoutes.use(noStore);
authRoutes.post("/login", limiter, async (req, res) => { ok(res, await login(loginInput.parse(req.body), requestId(res))); });
authRoutes.post("/refresh", limiter, async (req, res) => { ok(res, await refresh(refreshInput.parse(req.body).refreshToken, requestId(res))); });
authRoutes.get("/me", requireAuth, (_req, res) => { ok(res, actor(res)); });
authRoutes.post("/logout", requireAuth, async (_req, res) => { await logout(actor(res), res.locals.sessionId, requestId(res)); res.status(204).end(); });
authRoutes.post("/register", requireAuth, limiter, async (req, res) => { ok(res, await registerUser(actor(res), registerInput.parse(req.body), requestId(res)), 201); });
authRoutes.use(errors);

securedRoutes.use(noStore, requireAuth);
securedRoutes.get("/contacts/:id", async (req, res) => {
  const a = actor(res);
  const record = await prisma.contact.findFirst({ where: { id: uuid.parse(req.params.id), organizationId: a.organizationId }, select: { id: true, organizationId: true, ownerId: true, teamId: true, name: true, email: true, phone: true, jobTitle: true } });
  if (!record || !canAccess(a, "contact", record)) throw new AuthError(404, "Record not found");
  if (a.role === "MARKETING") { const { phone, ...safe } = record; ok(res, safe); return; }
  ok(res, record);
});
securedRoutes.get("/opportunities/:id", async (req, res) => {
  const a = actor(res);
  const record = await prisma.opportunity.findFirst({ where: { id: uuid.parse(req.params.id), organizationId: a.organizationId }, select: { id: true, organizationId: true, ownerId: true, teamId: true, title: true, amount: true, currency: true, stageId: true, members: { select: { userId: true, role: true } } } });
  if (!record || !canAccess(a, "opportunity", record)) throw new AuthError(404, "Record not found");
  const { members, amount, ...safe } = record;
  ok(res, canViewAmount(a) ? { ...safe, amount } : safe);
});
securedRoutes.get("/audit", async (req, res) => {
  const a = actor(res);
  if (a.role !== "CRM_ADMIN") throw new AuthError(403, "Administrator access required");
  const limit = z.coerce.number().int().min(1).max(100).default(25).parse(req.query.limit);
  const offset = z.coerce.number().int().min(0).max(100000).default(0).parse(req.query.offset);
  const records = await prisma.auditLog.findMany({ where: { organizationId: a.organizationId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit, select: { id: true, actorId: true, action: true, entityType: true, entityId: true, requestId: true, createdAt: true } });
  ok(res, { records, limit, offset });
});
securedRoutes.use(errors);
