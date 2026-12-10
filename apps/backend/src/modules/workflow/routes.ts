import { Router, type Response, type Request, type NextFunction } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { Prisma } from "../../generated/prisma/client.js";
import { requireAuth } from "../auth/routes.js";
import { AuthError } from "../auth/service.js";
import { canAccess, type Actor } from "../auth/policy.js";

export const workflowRoutes = Router();
type Tx = Prisma.TransactionClient;
const uuid = z.string().uuid();
const version = z.number().int().min(0).max(2147483646);
const label = z.string().trim().min(1).max(120);
const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).max(100000).default(0) });
const actor = (res: Response): Actor => res.locals.actor;
const missing = () => new AuthError(404, "Record not found");
const conflict = () => new AuthError(409, "Record changed; reload and retry");
const sales = (a: Actor) => { if (!["CRM_ADMIN", "SALES_MANAGER", "SALES_REP"].includes(a.role)) throw new AuthError(403, "Sales access required"); };
const configure = (a: Actor) => { if (!["CRM_ADMIN", "SALES_MANAGER"].includes(a.role)) throw new AuthError(403, "Manager access required"); };
const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
const atomic = <T>(work: (tx: Tx) => Promise<T>) => prisma.$transaction(work, { isolationLevel: "Serializable" });
function scope(a: Actor) {
  return a.role === "CRM_ADMIN" ? { organizationId: a.organizationId } : { organizationId: a.organizationId, OR: [{ ownerId: a.id }, { teamId: { in: a.teamIds } }] };
}
function deals(a: Actor): Prisma.OpportunityWhereInput {
  return a.role === "CRM_ADMIN" ? { organizationId: a.organizationId } : { organizationId: a.organizationId, OR: [{ ownerId: a.id }, { teamId: { in: a.teamIds } }, { members: { some: { userId: a.id } } }] };
}
async function audit(tx: Tx, a: Actor, res: Response, entityType: string, entityId: string, action: string) {
  await tx.auditLog.create({ data: { organizationId: a.organizationId, actorId: a.id, entityType, entityId, action, requestId: String(res.getHeader("X-Request-ID") ?? "") } });
}
async function deal(tx: Tx, a: Actor, id: string, write = false) {
  const row = await tx.opportunity.findFirst({ where: { organizationId: a.organizationId, id }, include: { members: true, stage: true } });
  if (!row || !canAccess(a, "opportunity", row, write)) throw missing();
  return row;
}
workflowRoutes.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
const stageInput = z.object({ name: label, probability: z.number().int().min(0).max(100), kind: z.enum(["OPEN", "WON", "LOST"]) }).strict().refine(s => s.kind === "WON" ? s.probability === 100 : s.kind === "LOST" ? s.probability === 0 : s.probability > 0 && s.probability < 100);
const pipelineInput = z.object({ name: label, stages: z.array(stageInput).min(3).max(20) }).strict().refine(p => p.stages.filter(s => s.kind === "WON").length === 1 && p.stages.filter(s => s.kind === "LOST").length === 1 && p.stages[0].kind === "OPEN" && new Set(p.stages.map(s => s.name.toLowerCase())).size === p.stages.length);
workflowRoutes.post("/pipelines", requireAuth, async (req, res) => {
  const a = actor(res); configure(a); const input = pipelineInput.parse(req.body);
  const row = await atomic(async tx => {
    const p = await tx.pipeline.create({ data: { organizationId: a.organizationId, name: input.name } });
    await tx.pipelineStage.createMany({ data: input.stages.map((s, position) => ({ ...s, position, pipelineId: p.id, organizationId: a.organizationId })) });
    await audit(tx, a, res, "Pipeline", p.id, "CREATE");
    return tx.pipeline.findUniqueOrThrow({ where: { id: p.id }, include: { stages: { orderBy: { position: "asc" } } } });
  }); ok(res, row, 201);
});
workflowRoutes.patch("/pipelines/:id", requireAuth, async (req, res) => {
  const a = actor(res); configure(a); const id = uuid.parse(req.params.id); const input = z.object({ name: label }).strict().parse(req.body);
  const row = await atomic(async tx => {
    if (!await tx.pipeline.findFirst({ where: { id, organizationId: a.organizationId } })) throw missing();
    const result = await tx.pipeline.update({ where: { id }, data: input }); await audit(tx, a, res, "Pipeline", id, "UPDATE"); return result;
  }); ok(res, row);
});
workflowRoutes.patch("/pipelines/:id/stages/:stageId", requireAuth, async (req, res) => {
  const a = actor(res); configure(a); const id = uuid.parse(req.params.id), stageId = uuid.parse(req.params.stageId);
  const input = z.object({ name: label, probability: z.number().int().min(0).max(100) }).strict().parse(req.body);
  const row = await atomic(async tx => {
    const s = await tx.pipelineStage.findFirst({ where: { organizationId: a.organizationId, pipelineId: id, id: stageId } }); if (!s) throw missing();
    stageInput.parse({ ...input, kind: s.kind });
    const result = await tx.pipelineStage.update({ where: { id: stageId }, data: input }); await audit(tx, a, res, "PipelineStage", stageId, "UPDATE"); return result;
  }); ok(res, row);
});
workflowRoutes.get("/pipelines/:id/board", requireAuth, async (req, res) => {
  const a = actor(res); sales(a); const id = uuid.parse(req.params.id); const { limit, offset } = page.strict().parse(req.query);
  const p = await prisma.pipeline.findFirst({ where: { organizationId: a.organizationId, id }, include: { stages: { orderBy: { position: "asc" } } } }); if (!p) throw missing();
  const columns = await Promise.all(p.stages.map(async stage => {
    const rows = await prisma.opportunity.findMany({ where: { ...deals(a), pipelineId: id, stageId: stage.id }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: offset, take: limit + 1 });
    return { stage, records: rows.slice(0, limit), hasMore: rows.length > limit };
  })); ok(res, { pipelineId: id, name: p.name, columns, limit, offset });
});
workflowRoutes.patch("/opportunities/:id/stage", requireAuth, async (req, res) => {
  const a = actor(res); sales(a); const id = uuid.parse(req.params.id); const input = z.object({ stageId: uuid, version }).strict().parse(req.body);
  const row = await atomic(async tx => {
    const current = await deal(tx, a, id, true); if (current.version !== input.version) throw conflict();
    if (current.stageId === input.stageId) return await tx.opportunity.findUniqueOrThrow({ where: { id } });
    if (current.stage.kind !== "OPEN") throw new AuthError(409, "Closed opportunities cannot be moved");
    const target = await tx.pipelineStage.findFirst({ where: { organizationId: a.organizationId, pipelineId: current.pipelineId, id: input.stageId } }); if (!target) throw new AuthError(400, "Stage must belong to this pipeline");
    const changed = await tx.opportunity.updateMany({ where: { organizationId: a.organizationId, id, version: input.version }, data: { stageId: target.id, version: { increment: 1 } } }); if (!changed.count) throw conflict();
    await audit(tx, a, res, "Opportunity", id, `STAGE_${target.kind}`); return tx.opportunity.findUniqueOrThrow({ where: { id } });
  }); ok(res, row);
});
workflowRoutes.get("/opportunities/:id/members", requireAuth, async (req, res) => {
  const a = actor(res); sales(a); const id = uuid.parse(req.params.id); const { limit, offset } = page.strict().parse(req.query);
  await deal(prisma, a, id);
  const rows = await prisma.opportunityMember.findMany({ where: { organizationId: a.organizationId, opportunityId: id }, select: { userId: true, role: true, createdAt: true, user: { select: { name: true, isActive: true } } }, orderBy: { userId: "asc" }, skip: offset, take: limit + 1 }); ok(res, { records: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit });
});
for (const method of ["put", "delete"] as const) {
  workflowRoutes[method]("/opportunities/:id/members/:userId", requireAuth, async (req, res) => {
    const a = actor(res); sales(a); const id = uuid.parse(req.params.id), userId = uuid.parse(req.params.userId);
    const input = method === "put" ? z.object({ role: z.enum(["COLLABORATOR", "VIEWER"]) }).strict().parse(req.body) : null;
    await atomic(async tx => {
      const current = await deal(tx, a, id, true);
      if (a.role !== "CRM_ADMIN" && a.id !== current.ownerId && !(a.role === "SALES_MANAGER" && current.teamId && a.teamIds.includes(current.teamId))) throw new AuthError(403, "Only owners and managers may manage collaborators");
      const key = { organizationId: a.organizationId, opportunityId: id, userId };
      if (input) {
        const user = await tx.user.findFirst({ where: { organizationId: a.organizationId, id: userId, isActive: true, role: { in: ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP"] } } }); if (!user) throw missing();
        if (a.role !== "CRM_ADMIN" && (!current.teamId || !await tx.teamMember.findFirst({ where: { organizationId: a.organizationId, teamId: current.teamId, userId } }))) throw new AuthError(403, "Collaborator must belong to the opportunity team");
        const previous = await tx.opportunityMember.findUnique({ where: { organizationId_opportunityId_userId: key } });
        if (previous?.role === input.role) return;
        await tx.opportunityMember.upsert({ where: { organizationId_opportunityId_userId: key }, create: { ...key, role: input.role }, update: { role: input.role } });
        await audit(tx, a, res, "Opportunity", id, "UPSERT_MEMBER");
      } else {
        const deleted = await tx.opportunityMember.deleteMany({ where: key }); if (deleted.count) await audit(tx, a, res, "Opportunity", id, "REMOVE_MEMBER");
      }
    }); res.status(204).end();
  });
}
const targetFields = { leadId: uuid.optional(), contactId: uuid.optional(), companyId: uuid.optional(), opportunityId: uuid.optional() };
type Target = { leadId?: string | null; contactId?: string | null; companyId?: string | null; opportunityId?: string | null };
const targetCount = (x: Target) => [x.leadId, x.contactId, x.companyId, x.opportunityId].filter(Boolean).length;
async function targetAccess(tx: Tx, a: Actor, target: Target, write = false) {
  const organizationId = a.organizationId;
  if (target.opportunityId) { await deal(tx, a, target.opportunityId, write); return; }
  if (target.leadId) { const r = await tx.lead.findFirst({ where: { organizationId, id: target.leadId } }); if (!r || !canAccess(a, "lead", r, write)) throw missing(); }
  if (target.contactId) { const r = await tx.contact.findFirst({ where: { organizationId, id: target.contactId } }); if (!r || !canAccess(a, "contact", r, write)) throw missing(); }
  if (target.companyId) { const r = await tx.company.findFirst({ where: { organizationId, id: target.companyId } }); if (!r || !canAccess(a, "company", r, write)) throw missing(); }
}
function targets(a: Actor) { return [{ lead: scope(a) }, { contact: scope(a) }, { company: scope(a) }, { opportunity: deals(a) }]; }
const targetQuery = page.extend(targetFields).strict().refine(x => targetCount(x) <= 1);
const activityInput = z.object({ ...targetFields, kind: z.enum(["CALL", "EMAIL", "MEETING", "NOTE", "FOLLOW_UP"]), subject: z.string().trim().min(1).max(200), body: z.string().max(10000).optional(), occurredAt: z.string().datetime({ offset: true }).optional() }).strict().refine(x => targetCount(x) === 1);
workflowRoutes.post("/activities", requireAuth, async (req, res) => {
  const a = actor(res); sales(a); const input = activityInput.parse(req.body);
  const row = await atomic(async tx => { await targetAccess(tx, a, input, true); const r = await tx.activity.create({ data: { ...input, organizationId: a.organizationId, actorId: a.id } }); await audit(tx, a, res, "Activity", r.id, "CREATE"); return r; }); ok(res, row, 201);
});
workflowRoutes.get("/activities", requireAuth, async (req, res) => {
  const a = actor(res); sales(a); const { limit, offset, ...target } = targetQuery.parse(req.query);
  await targetAccess(prisma, a, target);
  const rows = await prisma.activity.findMany({ where: { organizationId: a.organizationId, ...target, OR: targets(a) }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }], skip: offset, take: limit + 1 }); ok(res, { records: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit });
});
const taskStatus = z.enum(["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);
const taskInput = z.object({ ...targetFields, title: z.string().trim().min(1).max(200), assigneeId: uuid.optional(), dueAt: z.string().datetime({ offset: true }).nullable().optional() }).strict().refine(x => targetCount(x) <= 1);
async function assignee(tx: Tx, a: Actor, id: string, target: Target) {
  const u = await tx.user.findFirst({ where: { organizationId: a.organizationId, id, isActive: true, role: { in: ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP"] } }, include: { teamMemberships: true } }); if (!u) throw missing();
  const teamIds = u.teamMemberships.map(m => m.teamId);
  if (id !== a.id && a.role !== "CRM_ADMIN" && !(a.role === "SALES_MANAGER" && teamIds.some(t => a.teamIds.includes(t)))) throw new AuthError(403, "Task assignment is restricted to your team");
  await targetAccess(tx, { id, organizationId: a.organizationId, role: u.role, teamIds }, target);
}
workflowRoutes.post("/tasks", requireAuth, async (req, res) => {
  const a = actor(res); sales(a); const input = taskInput.parse(req.body); const id = input.assigneeId ?? a.id;
  const row = await atomic(async tx => { await targetAccess(tx, a, input, true); await assignee(tx, a, id, input); const r = await tx.task.create({ data: { ...input, assigneeId: id, createdById: a.id, organizationId: a.organizationId } }); await audit(tx, a, res, "Task", r.id, "CREATE"); return r; }); ok(res, row, 201);
});
function taskScope(a: Actor): Prisma.TaskWhereInput {
  return { organizationId: a.organizationId, AND: [ { OR: [...targets(a), { leadId: null, contactId: null, companyId: null, opportunityId: null }] }, ...(a.role === "CRM_ADMIN" ? [] : [{ OR: [{ assigneeId: a.id }, { createdById: a.id }, ...(a.role === "SALES_MANAGER" ? [{ assignee: { teamMemberships: { some: { teamId: { in: a.teamIds } } } } }] : [])] }]) ] };
}
workflowRoutes.get("/tasks", requireAuth, async (req, res) => {
  const a = actor(res); sales(a); const { limit, offset, status, ...target } = page.extend({ ...targetFields, status: taskStatus.optional() }).strict().refine(x => targetCount(x) <= 1).parse(req.query); await targetAccess(prisma, a, target);
  const rows = await prisma.task.findMany({ where: { ...taskScope(a), ...target, ...(status ? { status } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit + 1 }); ok(res, { records: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit });
});
workflowRoutes.patch("/tasks/:id/status", requireAuth, async (req, res) => {
  const a = actor(res); sales(a); const id = uuid.parse(req.params.id); const input = z.object({ expectedStatus: taskStatus, status: taskStatus }).strict().parse(req.body);
  const row = await atomic(async tx => {
    const current = await tx.task.findFirst({ where: { ...taskScope(a), id } }); if (!current) throw missing();
    if (a.role !== "CRM_ADMIN" && current.assigneeId !== a.id && current.createdById !== a.id && a.role !== "SALES_MANAGER") throw new AuthError(403, "Task update denied");
    if (current.status !== input.expectedStatus) throw conflict();
    if (current.status === input.status) return current;
    if (["COMPLETED", "CANCELLED"].includes(current.status) || input.status === "OPEN") throw new AuthError(409, "Invalid task transition");
    const updated = await tx.task.updateMany({ where: { organizationId: a.organizationId, id, status: input.expectedStatus }, data: { status: input.status } }); if (!updated.count) throw conflict();
    await audit(tx, a, res, "Task", id, `STATUS_${input.status}`); return tx.task.findUniqueOrThrow({ where: { id } });
  }); ok(res, row);
});
workflowRoutes.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof AuthError) { res.status(err.status).json({ success: false, message: err.message }); return; }
  if (err instanceof z.ZodError) { res.status(400).json({ success: false, message: "Invalid input" }); return; }
  if (err instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2003", "P2014", "P2034"].includes(err.code)) { res.status(409).json({ success: false, message: "Duplicate, related record or concurrent change conflict" }); return; }
  next(err);
});
