import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { prisma } from "../../src/config/database.js";
import { redis } from "../../src/config/redis.js";
import { app } from "../../src/app.js";
import { hashPassword } from "../../src/modules/auth/password.js";

const base = "/api/v1/crm";
let a: string, b: string, adminId: string, repId: string, teamId: string, foreignId: string, contactId: string, pipelineId: string, stageId: string;
let admin: string, rep: string, marketing: string, foreign: string;
const password = "Synthetic-CRM-Password-2026";
const api = (method: "get" | "post" | "patch" | "put" | "delete", path: string, token = admin) => request(app)[method](base + path).set("Authorization", `Bearer ${token}`);
before(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "55440" || !/^\/clientsphere_p5_[a-f0-9]{12}$/.test(url.pathname)) throw new Error("Use scripts/phase05/test-isolated.ps1 only");
  const hash = await hashPassword(password);
  a = (await prisma.organization.create({ data: { name: "CRM A", slug: "crm-a" } })).id;
  b = (await prisma.organization.create({ data: { name: "CRM B", slug: "crm-b" } })).id;
  const user = (organizationId: string, label: string, role: "CRM_ADMIN" | "SALES_REP" | "MARKETING") => prisma.user.create({ data: { organizationId, name: label, email: `${label}@example.test`, emailNormalized: `${label}@example.test`, passwordHash: hash, role } });
  adminId = (await user(a, "admin", "CRM_ADMIN")).id; repId = (await user(a, "rep", "SALES_REP")).id;
  const mark = await user(a, "marketing", "MARKETING"); const outsider = await user(b, "foreign", "CRM_ADMIN");
  teamId = (await prisma.team.create({ data: { organizationId: a, name: "Shared" } })).id;
  await prisma.teamMember.createMany({ data: [{ organizationId: a, teamId, userId: repId }, { organizationId: a, teamId, userId: mark.id }] });
  contactId = (await prisma.contact.create({ data: { organizationId: a, ownerId: adminId, teamId, name: "Shared contact", phone: "0000000000" } })).id;
  foreignId = (await prisma.contact.create({ data: { organizationId: b, ownerId: outsider.id, name: "Private foreign contact" } })).id;
  pipelineId = (await prisma.pipeline.create({ data: { organizationId: a, name: "Sales" } })).id;
  stageId = (await prisma.pipelineStage.create({ data: { organizationId: a, pipelineId, name: "New", position: 0 } })).id;
  async function login(label: string, organization = "crm-a") {
    const r = await request(app).post("/api/v1/auth/login").send({ organization, email: `${label}@example.test`, password }); assert.equal(r.status, 200); return r.body.data.accessToken as string;
  }
  admin = await login("admin"); rep = await login("rep"); marketing = await login("marketing"); foreign = await login("foreign", "crm-b");
});
after(async () => { redis.disconnect(); await prisma.$disconnect(); });

test("authentication and strict payload validation", async () => {
  assert.equal((await request(app).get(base + "/leads")).status, 401);
  assert.equal((await api("post", "/leads").send({ name: "Injected", organizationId: b })).status, 400);
  assert.equal((await api("post", "/contacts").send({ name: "Bad", email: "invalid" })).status, 400);
});
test("lead CRUD, search, filter and pagination", async () => {
  const r = await api("post", "/leads", rep).send({ name: "Alpha prospect", email: "Alpha@Example.test" }); assert.equal(r.status, 201);
  const id = r.body.data.id; assert.equal(r.body.data.ownerId, repId);
  const patch = await api("patch", `/leads/${id}`, rep).send({ version: 0, status: "QUALIFIED" }); assert.equal(patch.status, 200); assert.equal(patch.body.data.version, 1);
  const list = await api("get", "/leads?q=alpha&status=QUALIFIED&limit=1", rep); assert.equal(list.status, 200); assert.equal(list.body.data.records[0].id, id);
  assert.equal((await api("get", "/leads?limit=101", rep)).status, 400);
  assert.equal((await api("delete", `/leads/${id}?version=1`, rep)).status, 204);
  assert.equal((await api("get", `/leads/${id}`, rep)).status, 404);
});
test("normalized duplicate contacts are rejected within a tenant", async () => {
  assert.equal((await api("post", "/contacts").send({ name: "Contact 1", email: "Duplicate@Example.test" })).status, 201);
  assert.equal((await api("post", "/contacts").send({ name: "Contact 2", email: "duplicate@example.test" })).status, 409);
  assert.equal((await api("post", "/contacts", foreign).send({ name: "Contact 3", email: "duplicate@example.test" })).status, 201);
});
test("cross-tenant records and private lists are hidden", async () => {
  assert.equal((await api("get", `/contacts/${foreignId}`)).status, 404);
  assert.equal((await api("patch", `/contacts/${foreignId}`).send({ name: "No", version: 0 })).status, 404);
  const r = await api("get", "/contacts", rep); assert.equal(r.status, 200); assert.ok(r.body.data.records.some((x: { id: string }) => x.id === contactId)); assert.ok(!r.body.data.records.some((x: { id: string }) => x.id === foreignId));
});
test("marketing phone fields are redacted and contact writes denied", async () => {
  const r = await api("get", `/contacts/${contactId}`, marketing); assert.equal(r.status, 200); assert.equal(r.body.data.phone, undefined);
  const list = await api("get", "/contacts", marketing); assert.equal(list.status, 200); assert.ok(list.body.data.records.every((r: { phone?: string }) => r.phone === undefined));
  assert.equal((await api("patch", `/contacts/${contactId}`, marketing).send({ version: 0, name: "No" })).status, 403);
  assert.equal((await api("patch", `/contacts/${contactId}`, rep).send({ version: 0, name: "No" })).status, 404);
});
test("two concurrent edits produce one success and one conflict", async () => {
  const r = await api("post", "/companies").send({ name: "Concurrent company" }); assert.equal(r.status, 201); const id = r.body.data.id;
  const edits = await Promise.all([api("patch", `/companies/${id}`).send({ name: "A", version: 0 }), api("patch", `/companies/${id}`).send({ name: "B", version: 0 })]);
  assert.deepEqual(edits.map(x => x.status).sort(), [200, 409]);
  assert.equal((await api("delete", `/companies/${id}?version=0`)).status, 409);
});
test("many-to-many associations are idempotent and tenant scoped", async () => {
  const c1 = (await api("post", "/companies").send({ name: "Company One", domain: "one.example.test" })).body.data.id;
  const c2 = (await api("post", "/companies").send({ name: "Company Two", domain: "two.example.test" })).body.data.id;
  for (const c of [c1, c1, c2]) assert.equal((await api("put", `/contacts/${contactId}/companies/${c}`).send({ relationship: "Advisor" })).status, 200);
  const r = await api("get", `/contacts/${contactId}/companies`); assert.equal(r.status, 200); assert.equal(r.body.data.records.length, 2);
  assert.equal((await api("put", `/contacts/${foreignId}/companies/${c1}`).send({})).status, 404);
  assert.equal((await api("delete", `/contacts/${contactId}/companies/${c1}`)).status, 204);
  assert.equal((await api("get", `/contacts/${contactId}/companies`)).body.data.records.length, 1);
});
test("opportunities validate related records and pipeline scope", async () => {
  const input = { title: "New deal", amount: "25000.00", pipelineId, stageId };
  assert.equal((await api("post", "/opportunities").send({ ...input, contactId: foreignId })).status, 404);
  assert.equal((await api("post", "/opportunities", foreign).send(input)).status, 400);
  const r = await api("post", "/opportunities").send(input); assert.equal(r.status, 201); const id = r.body.data.id;
  await prisma.opportunityMember.create({ data: { organizationId: a, opportunityId: id, userId: repId, role: "VIEWER" } });
  assert.equal((await api("get", `/opportunities/${id}`, rep)).status, 200);
  assert.equal((await api("patch", `/opportunities/${id}`, rep).send({ version: 0, title: "No" })).status, 404);
  await prisma.opportunityMember.updateMany({ where: { organizationId: a, opportunityId: id, userId: repId }, data: { role: "COLLABORATOR" } });
  assert.equal((await api("patch", `/opportunities/${id}`, rep).send({ version: 0, title: "Updated deal" })).status, 200);
  assert.equal((await api("delete", `/opportunities/${id}?version=1`, rep)).status, 403);
});
test("admin-only team creation and ownership changes", async () => {
  assert.equal((await api("post", "/teams", rep).send({ name: "Unauthorized" })).status, 403);
  const r = await api("post", "/teams").send({ name: "New team" }); assert.equal(r.status, 201); const id = r.body.data.id;
  assert.equal((await api("put", `/teams/${id}/members/${repId}`)).status, 204);
  const lead = (await api("post", "/leads").send({ name: "Assignment" })).body.data;
  assert.equal((await api("patch", `/leads/${lead.id}/ownership`, rep).send({ ownerId: repId, teamId: id, version: 0 })).status, 403);
  assert.equal((await api("patch", `/leads/${lead.id}/ownership`).send({ ownerId: repId, teamId: id, version: 0 })).status, 200);
  assert.equal((await api("get", `/leads/${lead.id}`, rep)).status, 200);
});
test("audits record mutations without request body or secrets", async () => {
  const row = (await api("post", "/leads").send({ name: "Audit example" })).body.data;
  const audit = await prisma.auditLog.findFirst({ where: { organizationId: a, actorId: adminId, entityType: "Lead", entityId: row.id, action: "CREATE" } });
  assert.ok(audit); assert.ok(audit.requestId); assert.equal(audit.metadata, null);
});
