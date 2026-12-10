import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { Prisma } from "../../generated/prisma/client.js";
import { requireAuth } from "../auth/routes.js";
import { AuthError } from "../auth/service.js";
import { canUseKind, type Actor, type RecordKind } from "../auth/policy.js";

export const crmRoutes = Router();
type Tx = Prisma.TransactionClient;
const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(150);
const email = z.string().trim().email().max(254).nullable();
const short = (max: number) => z.string().trim().min(1).max(max).nullable();
const version = z.number().int().min(0).max(2147483646);
const leadStatus = z.enum(["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "LOST"]);
const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).max(100000).default(0), q: z.string().trim().max(100).default("") }).strict();
const actor = (res: Response): Actor => res.locals.actor;
const missing = () => new AuthError(404, "Record not found");
const conflict = () => new AuthError(409, "Record changed; reload and retry");
function role(a: Actor, kind: RecordKind, write = false) { if (!canUseKind(a, kind, write)) throw new AuthError(403, "Permission denied"); }
function admin(a: Actor) { if (a.role !== "CRM_ADMIN") throw new AuthError(403, "Administrator access required"); }
function scope(a: Actor, write = false) {
  if (a.role === "CRM_ADMIN") return { organizationId: a.organizationId };
  return { organizationId: a.organizationId, OR: [{ ownerId: a.id }, ...(!write || a.role === "SALES_MANAGER" ? [{ teamId: { in: a.teamIds } }] : [])] };
}
function opportunityScope(a: Actor, write = false): Prisma.OpportunityWhereInput {
  if (a.role === "CRM_ADMIN") return { organizationId: a.organizationId };
  return { organizationId: a.organizationId, OR: [{ ownerId: a.id }, ...(!write || a.role === "SALES_MANAGER" ? [{ teamId: { in: a.teamIds } }] : []), { members: { some: { userId: a.id, ...(write ? { role: "COLLABORATOR" as const } : {}) } } }] };
}
function ok(res: Response, data: unknown, status = 200) { res.status(status).json({ success: true, data }); }
async function audit(tx: Tx, a: Actor, res: Response, entityType: string, entityId: string, action: string) {
  await tx.auditLog.create({ data: { organizationId: a.organizationId, actorId: a.id, entityType, entityId, action, requestId: String(res.getHeader("X-Request-ID") ?? "") } });
}
function atomic<T>(work: (tx: Tx) => Promise<T>) { return prisma.$transaction(work, { isolationLevel: "Serializable" }); }
function safeContact<T extends { phone: string | null; emailNormalized: string | null }>(a: Actor, r: T) {
  const { emailNormalized, phone, ...rest } = r;
  return a.role === "MARKETING" ? rest : { ...rest, phone };
}
async function allowedTeam(tx: Tx, a: Actor, teamId: string | null | undefined) {
  if (!teamId) return;
  if (!await tx.team.findFirst({ where: { organizationId: a.organizationId, id: teamId } }) || (a.role !== "CRM_ADMIN" && !a.teamIds.includes(teamId))) throw missing();
}
async function related(tx: Tx, a: Actor, contactId?: string | null, companyId?: string | null) {
  if (contactId && (!canUseKind(a, "contact") || !await tx.contact.findFirst({ where: { ...scope(a), id: contactId } }))) throw missing();
  if (companyId && (!canUseKind(a, "company") || !await tx.company.findFirst({ where: { ...scope(a), id: companyId } }))) throw missing();
}
crmRoutes.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
function safeLead<T extends { emailNormalized: string | null }>(record: T) { const { emailNormalized, ...safe } = record; return safe; }
const leadFields = z.object({name, email: email.optional(), phone: short(40).optional(), source: short(80).optional(), status: leadStatus.optional()}).strict();
const leadCreate = leadFields.extend({ teamId: uuid.nullable().optional() });
const leadPatch = leadFields.partial().extend({ version }).refine(v => Object.keys(v).length > 1);
crmRoutes.get("/leads", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "lead");
  const { q, limit, offset, status } = page.extend({ status: leadStatus.optional() }).parse(req.query);
  const records = await prisma.lead.findMany({ where: { ...scope(a), ...(q ? { name: { contains: q, mode: "insensitive" } } : {}), ...(status ? { status } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit + 1 });
  ok(res, { records: records.slice(0, limit).map(record => safeLead(record)), limit, offset, hasMore: records.length > limit });
});
crmRoutes.get("/leads/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "lead");
  const record = await prisma.lead.findFirst({ where: { ...scope(a), id: uuid.parse(req.params.id) } });
  if (!record) throw missing(); ok(res, safeLead(record));
});
crmRoutes.post("/leads", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "lead", true); const input = leadCreate.parse(req.body);
  const record = await atomic(async tx => {
    await allowedTeam(tx, a, input.teamId);

    const result = await tx.lead.create({ data: { ...input, organizationId: a.organizationId, ownerId: a.id, emailNormalized: input.email === undefined ? undefined : input.email?.toLowerCase() ?? null } });
    await audit(tx, a, res, "Lead", result.id, "CREATE"); return result;
  }); ok(res, safeLead(record), 201);
});
crmRoutes.patch("/leads/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "lead", true); const id = uuid.parse(req.params.id); const { version: expected, ...input } = leadPatch.parse(req.body);
  const record = await atomic(async tx => {
    const current = await tx.lead.findFirst({ where: { ...scope(a, true), id } });
    if (!current) throw missing(); if (current.version !== expected) throw conflict();

    const result = await tx.lead.updateMany({ where: { ...scope(a, true), id, version: expected }, data: { ...input, version: { increment: 1 }, emailNormalized: input.email === undefined ? undefined : input.email?.toLowerCase() ?? null } });
    if (result.count !== 1) throw conflict();
    await audit(tx, a, res, "Lead", id, "UPDATE");
    return tx.lead.findUniqueOrThrow({ where: { id } });
  }); ok(res, safeLead(record));
});
crmRoutes.delete("/leads/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "lead", true); const id = uuid.parse(req.params.id); const expected = z.string().regex(/^\d+$/).transform(Number).pipe(version).parse(req.query.version);
  await atomic(async tx => {
    const current = await tx.lead.findFirst({ where: { ...scope(a, true), id } });
    if (!current) throw missing(); if (current.version !== expected) throw conflict();
    if (a.role !== "CRM_ADMIN" && current.ownerId !== a.id && !(a.role === "SALES_MANAGER" && current.teamId && a.teamIds.includes(current.teamId))) throw new AuthError(403, "Deletion requires ownership or management permission");
    const result = await tx.lead.deleteMany({ where: { organizationId: a.organizationId, id, version: expected } });
    if (result.count !== 1) throw conflict(); await audit(tx, a, res, "Lead", id, "DELETE");
  }); res.status(204).end();
});
crmRoutes.patch("/leads/:id/ownership", requireAuth, async (req, res) => {
  const a = actor(res); admin(a); const id = uuid.parse(req.params.id);
  const input = z.object({ ownerId: uuid, teamId: uuid.nullable(), version }).strict().parse(req.body);
  const record = await atomic(async tx => {
    const current = await tx.lead.findFirst({ where: { organizationId: a.organizationId, id } });
    if (!current) throw missing(); if (current.version !== input.version) throw conflict();
    if (!await tx.user.findFirst({ where: { organizationId: a.organizationId, id: input.ownerId, isActive: true, role: { in: ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP", "MARKETING"] } } })) throw missing();
    await allowedTeam(tx, a, input.teamId);
    if (input.teamId && !await tx.teamMember.findFirst({ where: { organizationId: a.organizationId, teamId: input.teamId, userId: input.ownerId } })) throw new AuthError(400, "Owner must belong to assigned team");
    const result = await tx.lead.updateMany({ where: { organizationId: a.organizationId, id, version: input.version }, data: { ownerId: input.ownerId, teamId: input.teamId, version: { increment: 1 } } });
    if (result.count !== 1) throw conflict(); await audit(tx, a, res, "Lead", id, "REASSIGN"); return tx.lead.findUniqueOrThrow({ where: { id } });
  }); ok(res, safeLead(record));
});
const contactFields = z.object({name, email: email.optional(), phone: short(40).optional(), jobTitle: short(100).optional()}).strict();
const contactCreate = contactFields.extend({ teamId: uuid.nullable().optional() });
const contactPatch = contactFields.partial().extend({ version }).refine(v => Object.keys(v).length > 1);
crmRoutes.get("/contacts", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "contact");
  const { q, limit, offset } = page.parse(req.query);
  const records = await prisma.contact.findMany({ where: { ...scope(a), ...(q ? { name: { contains: q, mode: "insensitive" } } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit + 1 });
  ok(res, { records: records.slice(0, limit).map(record => safeContact(a, record)), limit, offset, hasMore: records.length > limit });
});
crmRoutes.get("/contacts/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "contact");
  const record = await prisma.contact.findFirst({ where: { ...scope(a), id: uuid.parse(req.params.id) } });
  if (!record) throw missing(); ok(res, safeContact(a, record));
});
crmRoutes.post("/contacts", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "contact", true); const input = contactCreate.parse(req.body);
  const record = await atomic(async tx => {
    await allowedTeam(tx, a, input.teamId);

    const result = await tx.contact.create({ data: { ...input, organizationId: a.organizationId, ownerId: a.id, emailNormalized: input.email === undefined ? undefined : input.email?.toLowerCase() ?? null } });
    await audit(tx, a, res, "Contact", result.id, "CREATE"); return result;
  }); ok(res, safeContact(a, record), 201);
});
crmRoutes.patch("/contacts/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "contact", true); const id = uuid.parse(req.params.id); const { version: expected, ...input } = contactPatch.parse(req.body);
  const record = await atomic(async tx => {
    const current = await tx.contact.findFirst({ where: { ...scope(a, true), id } });
    if (!current) throw missing(); if (current.version !== expected) throw conflict();

    const result = await tx.contact.updateMany({ where: { ...scope(a, true), id, version: expected }, data: { ...input, version: { increment: 1 }, emailNormalized: input.email === undefined ? undefined : input.email?.toLowerCase() ?? null } });
    if (result.count !== 1) throw conflict();
    await audit(tx, a, res, "Contact", id, "UPDATE");
    return tx.contact.findUniqueOrThrow({ where: { id } });
  }); ok(res, safeContact(a, record));
});
crmRoutes.delete("/contacts/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "contact", true); const id = uuid.parse(req.params.id); const expected = z.string().regex(/^\d+$/).transform(Number).pipe(version).parse(req.query.version);
  await atomic(async tx => {
    const current = await tx.contact.findFirst({ where: { ...scope(a, true), id } });
    if (!current) throw missing(); if (current.version !== expected) throw conflict();
    if (a.role !== "CRM_ADMIN" && current.ownerId !== a.id && !(a.role === "SALES_MANAGER" && current.teamId && a.teamIds.includes(current.teamId))) throw new AuthError(403, "Deletion requires ownership or management permission");
    const result = await tx.contact.deleteMany({ where: { organizationId: a.organizationId, id, version: expected } });
    if (result.count !== 1) throw conflict(); await audit(tx, a, res, "Contact", id, "DELETE");
  }); res.status(204).end();
});
crmRoutes.patch("/contacts/:id/ownership", requireAuth, async (req, res) => {
  const a = actor(res); admin(a); const id = uuid.parse(req.params.id);
  const input = z.object({ ownerId: uuid, teamId: uuid.nullable(), version }).strict().parse(req.body);
  const record = await atomic(async tx => {
    const current = await tx.contact.findFirst({ where: { organizationId: a.organizationId, id } });
    if (!current) throw missing(); if (current.version !== input.version) throw conflict();
    if (!await tx.user.findFirst({ where: { organizationId: a.organizationId, id: input.ownerId, isActive: true, role: { in: ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP"] } } })) throw missing();
    await allowedTeam(tx, a, input.teamId);
    if (input.teamId && !await tx.teamMember.findFirst({ where: { organizationId: a.organizationId, teamId: input.teamId, userId: input.ownerId } })) throw new AuthError(400, "Owner must belong to assigned team");
    const result = await tx.contact.updateMany({ where: { organizationId: a.organizationId, id, version: input.version }, data: { ownerId: input.ownerId, teamId: input.teamId, version: { increment: 1 } } });
    if (result.count !== 1) throw conflict(); await audit(tx, a, res, "Contact", id, "REASSIGN"); return tx.contact.findUniqueOrThrow({ where: { id } });
  }); ok(res, safeContact(a, record));
});
function safeCompany<T extends { domainNormalized: string | null }>(record: T) { const { domainNormalized, ...safe } = record; return safe; }
const companyFields = z.object({name, domain: z.string().trim().max(253).regex(/^[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*\.[A-Za-z]{2,63}$/).nullable().optional(), industry: short(100).optional()}).strict();
const companyCreate = companyFields.extend({ teamId: uuid.nullable().optional() });
const companyPatch = companyFields.partial().extend({ version }).refine(v => Object.keys(v).length > 1);
crmRoutes.get("/companies", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "company");
  const { q, limit, offset } = page.parse(req.query);
  const records = await prisma.company.findMany({ where: { ...scope(a), ...(q ? { name: { contains: q, mode: "insensitive" } } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit + 1 });
  ok(res, { records: records.slice(0, limit).map(record => safeCompany(record)), limit, offset, hasMore: records.length > limit });
});
crmRoutes.get("/companies/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "company");
  const record = await prisma.company.findFirst({ where: { ...scope(a), id: uuid.parse(req.params.id) } });
  if (!record) throw missing(); ok(res, safeCompany(record));
});
crmRoutes.post("/companies", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "company", true); const input = companyCreate.parse(req.body);
  const record = await atomic(async tx => {
    await allowedTeam(tx, a, input.teamId);

    const result = await tx.company.create({ data: { ...input, organizationId: a.organizationId, ownerId: a.id, domainNormalized: input.domain === undefined ? undefined : input.domain?.toLowerCase() ?? null } });
    await audit(tx, a, res, "Company", result.id, "CREATE"); return result;
  }); ok(res, safeCompany(record), 201);
});
crmRoutes.patch("/companies/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "company", true); const id = uuid.parse(req.params.id); const { version: expected, ...input } = companyPatch.parse(req.body);
  const record = await atomic(async tx => {
    const current = await tx.company.findFirst({ where: { ...scope(a, true), id } });
    if (!current) throw missing(); if (current.version !== expected) throw conflict();

    const result = await tx.company.updateMany({ where: { ...scope(a, true), id, version: expected }, data: { ...input, version: { increment: 1 }, domainNormalized: input.domain === undefined ? undefined : input.domain?.toLowerCase() ?? null } });
    if (result.count !== 1) throw conflict();
    await audit(tx, a, res, "Company", id, "UPDATE");
    return tx.company.findUniqueOrThrow({ where: { id } });
  }); ok(res, safeCompany(record));
});
crmRoutes.delete("/companies/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "company", true); const id = uuid.parse(req.params.id); const expected = z.string().regex(/^\d+$/).transform(Number).pipe(version).parse(req.query.version);
  await atomic(async tx => {
    const current = await tx.company.findFirst({ where: { ...scope(a, true), id } });
    if (!current) throw missing(); if (current.version !== expected) throw conflict();
    if (a.role !== "CRM_ADMIN" && current.ownerId !== a.id && !(a.role === "SALES_MANAGER" && current.teamId && a.teamIds.includes(current.teamId))) throw new AuthError(403, "Deletion requires ownership or management permission");
    const result = await tx.company.deleteMany({ where: { organizationId: a.organizationId, id, version: expected } });
    if (result.count !== 1) throw conflict(); await audit(tx, a, res, "Company", id, "DELETE");
  }); res.status(204).end();
});
crmRoutes.patch("/companies/:id/ownership", requireAuth, async (req, res) => {
  const a = actor(res); admin(a); const id = uuid.parse(req.params.id);
  const input = z.object({ ownerId: uuid, teamId: uuid.nullable(), version }).strict().parse(req.body);
  const record = await atomic(async tx => {
    const current = await tx.company.findFirst({ where: { organizationId: a.organizationId, id } });
    if (!current) throw missing(); if (current.version !== input.version) throw conflict();
    if (!await tx.user.findFirst({ where: { organizationId: a.organizationId, id: input.ownerId, isActive: true, role: { in: ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP"] } } })) throw missing();
    await allowedTeam(tx, a, input.teamId);
    if (input.teamId && !await tx.teamMember.findFirst({ where: { organizationId: a.organizationId, teamId: input.teamId, userId: input.ownerId } })) throw new AuthError(400, "Owner must belong to assigned team");
    const result = await tx.company.updateMany({ where: { organizationId: a.organizationId, id, version: input.version }, data: { ownerId: input.ownerId, teamId: input.teamId, version: { increment: 1 } } });
    if (result.count !== 1) throw conflict(); await audit(tx, a, res, "Company", id, "REASSIGN"); return tx.company.findUniqueOrThrow({ where: { id } });
  }); ok(res, safeCompany(record));
});
const opportunityFields = z.object({title: name, amount: z.string().regex(/^\d{1,14}(\.\d{1,2})?$/).optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), expectedCloseAt: z.string().datetime({ offset: true }).nullable().optional(), contactId: uuid.nullable().optional(), companyId: uuid.nullable().optional()}).strict();
const opportunityCreate = opportunityFields.extend({ teamId: uuid.nullable().optional(), pipelineId: uuid, stageId: uuid });
const opportunityPatch = opportunityFields.partial().extend({ version }).refine(v => Object.keys(v).length > 1);
crmRoutes.get("/opportunities", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "opportunity");
  const { q, limit, offset } = page.parse(req.query);
  const records = await prisma.opportunity.findMany({ where: { ...opportunityScope(a), ...(q ? { title: { contains: q, mode: "insensitive" } } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit + 1 });
  ok(res, { records: records.slice(0, limit).map(record => record), limit, offset, hasMore: records.length > limit });
});
crmRoutes.get("/opportunities/:id", requireAuth, async (req, res) => {
  const a = actor(res); if (!canUseKind(a, "opportunity")) throw missing();
  const record = await prisma.opportunity.findFirst({ where: { ...opportunityScope(a), id: uuid.parse(req.params.id) } });
  if (!record) throw missing(); ok(res, record);
});
crmRoutes.post("/opportunities", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "opportunity", true); const input = opportunityCreate.parse(req.body);
  const record = await atomic(async tx => {
    await allowedTeam(tx, a, input.teamId);
    await related(tx, a, input.contactId, input.companyId);
    if (!await tx.pipelineStage.findFirst({ where: { organizationId: a.organizationId, pipelineId: input.pipelineId, id: input.stageId, kind: "OPEN" } })) throw new AuthError(400, "Invalid initial pipeline stage");
    const result = await tx.opportunity.create({ data: { ...input, organizationId: a.organizationId, ownerId: a.id } });
    await audit(tx, a, res, "Opportunity", result.id, "CREATE"); return result;
  }); ok(res, record, 201);
});
crmRoutes.patch("/opportunities/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "opportunity", true); const id = uuid.parse(req.params.id); const { version: expected, ...input } = opportunityPatch.parse(req.body);
  const record = await atomic(async tx => {
    const current = await tx.opportunity.findFirst({ where: { ...opportunityScope(a, true), id } });
    if (!current) throw missing(); if (current.version !== expected) throw conflict();
    await related(tx, a, input.contactId, input.companyId);
    const result = await tx.opportunity.updateMany({ where: { ...opportunityScope(a, true), id, version: expected }, data: { ...input, version: { increment: 1 } } });
    if (result.count !== 1) throw conflict();
    await audit(tx, a, res, "Opportunity", id, "UPDATE");
    return tx.opportunity.findUniqueOrThrow({ where: { id } });
  }); ok(res, record);
});
crmRoutes.delete("/opportunities/:id", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "opportunity", true); const id = uuid.parse(req.params.id); const expected = z.string().regex(/^\d+$/).transform(Number).pipe(version).parse(req.query.version);
  await atomic(async tx => {
    const current = await tx.opportunity.findFirst({ where: { ...opportunityScope(a, true), id } });
    if (!current) throw missing(); if (current.version !== expected) throw conflict();
    if (a.role !== "CRM_ADMIN" && current.ownerId !== a.id && !(a.role === "SALES_MANAGER" && current.teamId && a.teamIds.includes(current.teamId))) throw new AuthError(403, "Deletion requires ownership or management permission");
    const result = await tx.opportunity.deleteMany({ where: { organizationId: a.organizationId, id, version: expected } });
    if (result.count !== 1) throw conflict(); await audit(tx, a, res, "Opportunity", id, "DELETE");
  }); res.status(204).end();
});
crmRoutes.patch("/opportunities/:id/ownership", requireAuth, async (req, res) => {
  const a = actor(res); admin(a); const id = uuid.parse(req.params.id);
  const input = z.object({ ownerId: uuid, teamId: uuid.nullable(), version }).strict().parse(req.body);
  const record = await atomic(async tx => {
    const current = await tx.opportunity.findFirst({ where: { organizationId: a.organizationId, id } });
    if (!current) throw missing(); if (current.version !== input.version) throw conflict();
    if (!await tx.user.findFirst({ where: { organizationId: a.organizationId, id: input.ownerId, isActive: true, role: { in: ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP"] } } })) throw missing();
    await allowedTeam(tx, a, input.teamId);
    if (input.teamId && !await tx.teamMember.findFirst({ where: { organizationId: a.organizationId, teamId: input.teamId, userId: input.ownerId } })) throw new AuthError(400, "Owner must belong to assigned team");
    const result = await tx.opportunity.updateMany({ where: { organizationId: a.organizationId, id, version: input.version }, data: { ownerId: input.ownerId, teamId: input.teamId, version: { increment: 1 } } });
    if (result.count !== 1) throw conflict(); await audit(tx, a, res, "Opportunity", id, "REASSIGN"); return tx.opportunity.findUniqueOrThrow({ where: { id } });
  }); ok(res, record);
});

crmRoutes.get("/contacts/:id/companies", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "contact"); role(a, "company"); const id = uuid.parse(req.params.id); const { limit, offset, q } = page.parse(req.query);
  if (!await prisma.contact.findFirst({ where: { ...scope(a), id } })) throw missing();
  const rows = await prisma.contactCompany.findMany({ where: { organizationId: a.organizationId, contactId: id, company: { ...scope(a), ...(q ? { name: { contains: q, mode: "insensitive" } } : {}) } }, include: { company: true }, orderBy: [{ createdAt: "desc" }, { companyId: "desc" }], skip: offset, take: limit + 1 });
  ok(res, { records: rows.slice(0, limit).map(r => ({ company: safeCompany(r.company), relationship: r.relationship })), limit, offset, hasMore: rows.length > limit });
});
crmRoutes.put("/contacts/:id/companies/:companyId", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "contact", true); role(a, "company", true);
  const contactId = uuid.parse(req.params.id), companyId = uuid.parse(req.params.companyId);
  const { relationship } = z.object({ relationship: short(100).optional() }).strict().parse(req.body ?? {});
  const result = await atomic(async tx => {
    if (!await tx.contact.findFirst({ where: { ...scope(a, true), id: contactId } }) || !await tx.company.findFirst({ where: { ...scope(a, true), id: companyId } })) throw missing();
    const key = { organizationId: a.organizationId, contactId, companyId };
    const current = await tx.contactCompany.findUnique({ where: { organizationId_contactId_companyId: key } });
    if (current && current.relationship === (relationship ?? null)) return current;
    const row = await tx.contactCompany.upsert({ where: { organizationId_contactId_companyId: key }, create: { ...key, relationship }, update: { relationship: relationship ?? null } });
    await audit(tx, a, res, "Contact", contactId, "LINK_COMPANY"); return row;
  }); ok(res, result);
});
crmRoutes.delete("/contacts/:id/companies/:companyId", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "contact", true); role(a, "company", true);
  const contactId = uuid.parse(req.params.id), companyId = uuid.parse(req.params.companyId);
  await atomic(async tx => {
    if (!await tx.contact.findFirst({ where: { ...scope(a, true), id: contactId } }) || !await tx.company.findFirst({ where: { ...scope(a, true), id: companyId } })) throw missing();
    const result = await tx.contactCompany.deleteMany({ where: { organizationId: a.organizationId, contactId, companyId } });
    if (result.count) await audit(tx, a, res, "Contact", contactId, "UNLINK_COMPANY");
  }); res.status(204).end();
});
crmRoutes.get("/organization", requireAuth, async (_req, res) => {
  const a = actor(res); ok(res, await prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId }, select: { id: true, name: true, slug: true } }));
});
crmRoutes.patch("/organization", requireAuth, async (req, res) => {
  const a = actor(res); admin(a); const input = z.object({ name }).strict().parse(req.body);
  const row = await atomic(async tx => { const result = await tx.organization.update({ where: { id: a.organizationId }, data: input, select: { id: true, name: true, slug: true } }); await audit(tx, a, res, "Organization", a.organizationId, "UPDATE"); return result; }); ok(res, row);
});
crmRoutes.get("/teams", requireAuth, async (req, res) => {
  const a = actor(res); const { limit, offset, q } = page.parse(req.query);
  const rows = await prisma.team.findMany({ where: { organizationId: a.organizationId, ...(a.role === "CRM_ADMIN" ? {} : { id: { in: a.teamIds } }), ...(q ? { name: { contains: q, mode: "insensitive" } } : {}) }, orderBy: [{ name: "asc" }, { id: "asc" }], skip: offset, take: limit + 1 });
  ok(res, { records: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit });
});
crmRoutes.post("/teams", requireAuth, async (req, res) => {
  const a = actor(res); admin(a); const input = z.object({ name: z.string().trim().min(1).max(120) }).strict().parse(req.body);
  const row = await atomic(async tx => { const result = await tx.team.create({ data: { ...input, organizationId: a.organizationId } }); await audit(tx, a, res, "Team", result.id, "CREATE"); return result; }); ok(res, row, 201);
});
crmRoutes.get("/teams/:id/members", requireAuth, async (req, res) => {
  const a = actor(res); admin(a); const teamId = uuid.parse(req.params.id); const { limit, offset, q } = page.parse(req.query);
  if (!await prisma.team.findFirst({ where: { organizationId: a.organizationId, id: teamId } })) throw missing();
  const rows = await prisma.teamMember.findMany({ where: { organizationId: a.organizationId, teamId, ...(q ? { user: { name: { contains: q, mode: "insensitive" } } } : {}) }, select: { user: { select: { id: true, name: true, email: true, role: true, isActive: true } }, createdAt: true }, orderBy: [{ createdAt: "desc" }, { userId: "desc" }], skip: offset, take: limit + 1 }); ok(res, { records: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit });
});
for (const method of ["put", "delete"] as const) {
  crmRoutes[method]("/teams/:id/members/:userId", requireAuth, async (req, res) => {
    const a = actor(res); admin(a); const teamId = uuid.parse(req.params.id), userId = uuid.parse(req.params.userId);
    await atomic(async tx => {
      if (!await tx.team.findFirst({ where: { organizationId: a.organizationId, id: teamId } }) || !await tx.user.findFirst({ where: { organizationId: a.organizationId, id: userId, ...(method === "put" ? { isActive: true } : {}) } })) throw missing();
      const key = { organizationId: a.organizationId, teamId, userId };
      const count = method === "put" ? (await tx.teamMember.createMany({ data: [key], skipDuplicates: true })).count : (await tx.teamMember.deleteMany({ where: key })).count;
      if (count) await audit(tx, a, res, "Team", teamId, method === "put" ? "ADD_MEMBER" : "REMOVE_MEMBER");
    }); res.status(204).end();
  });
}
crmRoutes.get("/pipelines", requireAuth, async (req, res) => {
  const a = actor(res); role(a, "opportunity"); const { limit, offset, q } = page.parse(req.query);
  const rows = await prisma.pipeline.findMany({ where: { organizationId: a.organizationId, ...(q ? { name: { contains: q, mode: "insensitive" } } : {}) }, include: { stages: { orderBy: { position: "asc" } } }, orderBy: [{ name: "asc" }, { id: "asc" }], skip: offset, take: limit + 1 });
  ok(res, { records: rows.slice(0, limit), limit, offset, hasMore: rows.length > limit });
});
crmRoutes.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof AuthError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  if (error instanceof z.ZodError) { res.status(400).json({ success: false, message: "Invalid input" }); return; }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (["P2002", "P2003", "P2014", "P2034"].includes(error.code)) { res.status(409).json({ success: false, message: "Duplicate, related record or concurrent change conflict" }); return; }
    if (error.code === "P2025") { res.status(404).json({ success: false, message: "Record not found" }); return; }
  }
  next(error);
});
