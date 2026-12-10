import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { env } from "../../config/env.js";
import { requireAuth } from "../auth/routes.js";
import { AuthError } from "../auth/service.js";
import { canUseKind, canViewAmount, type Actor } from "../auth/policy.js";

export const analyticsRoutes = Router();
const max = 2000;
const query = z.object({ horizonDays: z.coerce.number().int().min(1).max(365).default(30) }).strict();
const money = z.string().regex(/^\d+\.\d{2}$/);
const count = z.number().int().nonnegative();
const status = z.enum(["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "LOST"]);
const currency = z.string().regex(/^[A-Z]{3}$/);
const output = z.object({
  version: z.literal("sales-v1"), asOf: z.string(), horizonDays: z.number().int().min(1).max(365), opportunityCount: count, leadCount: count,
  currencies: z.array(z.object({ currency, openCount: count, wonCount: count, lostCount: count, openValue: money, weightedOpenValue: money, horizonWeightedValue: money, wonValue: money, winRatePct: z.number().min(0).max(100).nullable(), averageWonCycleDays: z.number().nonnegative().nullable(), wonCycleSamples: count, velocityPerDay: money.nullable() }).strict()).max(max),
  stages: z.array(z.object({ pipelineId: z.string().uuid(), stageId: z.string().uuid(), currency, kind: z.enum(["OPEN","WON","LOST"]), count, value: money }).strict()).max(max),
  leadStatusCounts: z.object({ NEW: count, CONTACTED: count, QUALIFIED: count, CONVERTED: count, LOST: count }).strict(),
  priorities: z.array(z.object({ id: z.string().uuid(), score: z.number().int().min(0).max(100), status }).strict()).max(20)
}).strict();

analyticsRoutes.get("/analytics/summary", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const a: Actor = res.locals.actor;
  if (!canViewAmount(a) || !canUseKind(a, "lead")) throw new AuthError(403, "Sales access required");
  const { horizonDays } = query.parse(req.query);
  const token = process.env.LEAD_PROCESSOR_TOKEN;
  if (!token || token.length < 32) throw new AuthError(503, "Analytics not configured");
  const scope = a.role === "CRM_ADMIN" ? { organizationId: a.organizationId } : { organizationId: a.organizationId, OR: [{ ownerId: a.id }, { teamId: { in: a.teamIds } }] };
  const dealScope = a.role === "CRM_ADMIN" ? { organizationId: a.organizationId } : { organizationId: a.organizationId, OR: [{ ownerId: a.id }, { teamId: { in: a.teamIds } }, { members: { some: { userId: a.id } } }] };
  const snapshot = await prisma.$transaction(async tx => {
    const asOf = new Date();
    const [deals, leads] = await Promise.all([
      tx.opportunity.findMany({ where: { ...dealScope, createdAt: { lte: asOf } }, take: max + 1, orderBy: { id: "asc" }, select: { id: true, pipelineId: true, stageId: true, stage: { select: { kind: true, probability: true } }, amount: true, currency: true, createdAt: true, expectedCloseAt: true } }),
      tx.lead.findMany({ where: { ...scope, createdAt: { lte: asOf } }, take: max + 1, orderBy: { id: "asc" }, select: { id: true, status: true, score: true, createdAt: true } })
    ]);
    if (deals.length > max || leads.length > max) throw new AuthError(422, "Analytics snapshot exceeds supported record limit");
    const closed = deals.filter(d => d.stage.kind !== "OPEN").map(d => d.id);
    const events = closed.length ? await tx.auditLog.findMany({ where: { organizationId: a.organizationId, entityType: "Opportunity", entityId: { in: closed }, action: { in: ["STAGE_WON", "STAGE_LOST"] }, createdAt: { lte: asOf } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: max + 1, select: { entityId: true, action: true, createdAt: true } }) : [];
    if (events.length > max) throw new AuthError(422, "Analytics closure history exceeds supported limit");
    const closure = new Map<string, Date>();
    for (const event of events) {
      const key = `${event.entityId}:${event.action}`;
      if (!closure.has(key)) closure.set(key, event.createdAt);
    }
    return { asOf, horizonDays, leads, opportunities: deals.map(d => ({ id: d.id, pipelineId: d.pipelineId, stageId: d.stageId, kind: d.stage.kind, probability: d.stage.probability, amount: d.amount.toFixed(2), currency: d.currency, createdAt: d.createdAt, expectedCloseAt: d.expectedCloseAt, closedAt: closure.get(`${d.id}:STAGE_${d.stage.kind}`) ?? null })) };
  }, { isolationLevel: "RepeatableRead", timeout: 10000 });
  let result: z.infer<typeof output>;
  try {
    const response = await fetch(new URL("/v1/analytics/summary", env.INTELLIGENCE_URL), { method: "POST", headers: { "Content-Type": "application/json", "X-Processor-Token": token }, body: JSON.stringify(snapshot), signal: AbortSignal.timeout(8000), redirect: "error" });
    if (!response.ok) throw new AuthError(503, "Sales intelligence unavailable");
    const parsed = output.safeParse(await response.json());
    if (!parsed.success) throw new AuthError(502, "Invalid analytics response");
    result = parsed.data;
    const leads = new Map(snapshot.leads.map(l => [l.id, l]));
    const stages = new Set(snapshot.opportunities.map(d => `${d.pipelineId}:${d.stageId}:${d.currency}:${d.kind}`));
    if (result.opportunityCount !== snapshot.opportunities.length || result.leadCount !== leads.size || result.horizonDays !== horizonDays || Date.parse(result.asOf) !== snapshot.asOf.getTime() || result.priorities.some(l => { const original = leads.get(l.id); return !original || original.score !== l.score || original.status !== l.status; }) || result.stages.some(s => !stages.has(`${s.pipelineId}:${s.stageId}:${s.currency}:${s.kind}`))) throw new AuthError(502, "Analytics response does not match snapshot");
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(503, "Sales intelligence unavailable");
  }
  res.json({ success: true, data: result });
});

analyticsRoutes.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof AuthError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  if (error instanceof z.ZodError) { res.status(400).json({ success: false, message: "Invalid analytics query" }); return; }
  next(error);
});
