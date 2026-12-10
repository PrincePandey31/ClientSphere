import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { Prisma } from "../../generated/prisma/client.js";
import { env } from "../../config/env.js";
import { requireAuth } from "../auth/routes.js";
import { AuthError } from "../auth/service.js";
import { canUseKind, type Actor } from "../auth/policy.js";

export const importRoutes = Router();
const weight = z.number().int().min(0).max(100);
const weights = z.object({ name: weight.default(15), email: weight.default(35), phone: weight.default(25), source: weight.default(25) }).strict().refine(v => Object.values(v).reduce((a,b) => a+b, 0) <= 100);
const input = z.object({ csv: z.string().min(1).max(200000), mode: z.enum(["preview", "commit"]).default("preview"), weights: weights.optional() }).strict();
const row = z.object({ row: z.number().int().min(2), name: z.string().min(1).max(150), email: z.string().email().max(254).refine(v => v === v.toLowerCase()), phone: z.string().regex(/^\+?\d{7,15}$/).nullable(), source: z.string().min(1).max(80).nullable(), score: weight, factors: z.object({name: weight, email: weight, phone: weight, source: weight}).strict(), features: z.array(z.number().int().min(0).max(1)).length(4) }).strict().refine(r => Object.values(r.factors).reduce((a,b) => a+b,0) === r.score);
const report = z.object({ version: z.literal("lead-v1"), total: z.number().int().min(1).max(1000), records: z.array(row).max(1000), issues: z.array(z.object({ row: z.number().int().min(2), code: z.enum(["INVALID_ROW", "INVALID_NAME", "INVALID_EMAIL", "INVALID_PHONE", "INVALID_SOURCE", "DUPLICATE_EMAIL"]) }).strict()).max(1000) }).strict().refine(r => r.records.length + r.issues.length === r.total && new Set(r.records.map(x => x.email)).size === r.records.length && new Set([...r.records, ...r.issues].map(x => x.row)).size === r.total);

async function processCsv(payload: z.infer<typeof input>) {
  const token = process.env.LEAD_PROCESSOR_TOKEN;
  if (!token || token.length < 32) throw new AuthError(503, "Lead processor not configured");
  try {
    const response = await fetch(new URL("/v1/leads/process", env.INTELLIGENCE_URL), { method: "POST", headers: { "Content-Type": "application/json", "X-Processor-Token": token }, body: JSON.stringify({ csv: payload.csv, weights: payload.weights }), signal: AbortSignal.timeout(5000), redirect: "error" });
    if (response.status === 400 || response.status === 422) throw new AuthError(400, "Invalid CSV or scoring configuration");
    if (!response.ok) throw new AuthError(503, "Lead processor unavailable");
    const result = report.safeParse(await response.json());
    if (!result.success) throw new AuthError(502, "Invalid processor response");
    return result.data;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(503, "Lead processor unavailable");
  }
}

importRoutes.post("/imports/leads", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const a: Actor = res.locals.actor;
  if (!canUseKind(a, "lead", true)) throw new AuthError(403, "Permission denied");
  const payload = input.parse(req.body);
  const result = await processCsv(payload);
  if (payload.mode === "preview") {
    res.json({ success: true, data: { ...result, mode: "preview", valid: result.records.length, imported: 0 } });
    return;
  }
  const created = await prisma.$transaction(async tx => {
    if (!result.records.length) return [];
    const records = await tx.lead.createManyAndReturn({ data: result.records.map(r => ({ organizationId: a.organizationId, ownerId: a.id, name: r.name, email: r.email, emailNormalized: r.email, phone: r.phone, source: r.source, score: r.score })), skipDuplicates: true, select: { id: true, emailNormalized: true } });
    if (records.length) await tx.auditLog.createMany({ data: records.map(r => ({ organizationId: a.organizationId, actorId: a.id, action: "IMPORT", entityType: "Lead", entityId: r.id, requestId: String(res.getHeader("X-Request-ID") ?? ""), metadata: { scoringVersion: result.version } })) });
    return records;
  });
  res.json({ success: true, data: { mode: "commit", version: result.version, total: result.total, valid: result.records.length, imported: created.length, notImported: result.records.length - created.length, issues: result.issues } });
});

importRoutes.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof AuthError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  if (error instanceof z.ZodError) { res.status(400).json({ success: false, message: "Invalid input" }); return; }
  if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2003", "P2034"].includes(error.code)) { res.status(409).json({ success: false, message: "Import conflict; retry the batch" }); return; }
  next(error);
});
