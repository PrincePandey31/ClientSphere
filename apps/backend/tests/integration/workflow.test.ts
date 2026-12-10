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
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "55440" || !/^\/clientsphere_p6_[a-f0-9]{12}$/.test(url.pathname)) throw new Error("Use scripts/phase06/test-isolated.ps1 only");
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
const stages = [{ name: "New", kind: "OPEN", probability: 10 }, { name: "Proposal", kind: "OPEN", probability: 70 }, { name: "Won", kind: "WON", probability: 100 }, { name: "Lost", kind: "LOST", probability: 0 }];
async function newPipeline(name: string, token = admin) {
  const r = await api("post", "/pipelines", token).send({ name, stages }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data;
}
async function newDeal(p: any, token = admin) {
  const r = await api("post", "/opportunities", token).send({ title: "Workflow deal", pipelineId: p.id, stageId: p.stages[0].id }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data;
}
test("pipeline configuration enforces role and probability rules", async () => {
  assert.equal((await api("post", "/pipelines", rep).send({ name: "No", stages })).status, 403);
  assert.equal((await api("post", "/pipelines").send({ name: "Invalid", stages: stages.map(s => s.kind === "WON" ? { ...s, probability: 20 } : s) })).status, 400);
  const p = await newPipeline("Configuration");
  assert.equal((await api("patch", `/pipelines/${p.id}/stages/${p.stages[1].id}`).send({ name: "Review", probability: 65 })).status, 200);
  assert.equal((await api("patch", `/pipelines/${p.id}/stages/${p.stages[2].id}`).send({ name: "Won", probability: 50 })).status, 400);
});
test("stage moves use the correct pipeline and reject closed and stale deals", async () => {
  const p = await newPipeline("Transitions"), other = await newPipeline("Other stages"), d = await newDeal(p);
  assert.equal((await api("patch", `/opportunities/${d.id}/stage`).send({ stageId: other.stages[0].id, version: 0 })).status, 400);
  assert.equal((await api("patch", `/opportunities/${d.id}/stage`).send({ stageId: p.stages[1].id, version: 0 })).status, 200);
  assert.equal((await api("patch", `/opportunities/${d.id}/stage`).send({ stageId: p.stages[2].id, version: 0 })).status, 409);
  assert.equal((await api("patch", `/opportunities/${d.id}/stage`).send({ stageId: p.stages[2].id, version: 1 })).status, 200);
  assert.equal((await api("patch", `/opportunities/${d.id}/stage`).send({ stageId: p.stages[0].id, version: 2 })).status, 409);
});
test("concurrent stage changes cannot overwrite one another", async () => {
  const p = await newPipeline("Race"), d = await newDeal(p);
  const r = await Promise.all([1,3].map(i => api("patch", `/opportunities/${d.id}/stage`).send({ stageId: p.stages[i].id, version: 0 })));
  assert.deepEqual(r.map(x => x.status).sort(), [200,409]);
});
test("Kanban board hides private and foreign deals", async () => {
  const p = await newPipeline("Board"), d = await newDeal(p);
  const r = await api("get", `/pipelines/${p.id}/board`, rep); assert.equal(r.status, 200); assert.ok(r.body.data.columns.every((c: { records: {id: string}[] }) => c.records.every(x => x.id !== d.id)));
  assert.equal((await api("get", `/pipelines/${p.id}/board`, foreign)).status, 404);
  assert.equal((await api("get", `/pipelines/${p.id}/board`, marketing)).status, 403);
});
test("collaboration grants only requested rights and is revocable", async () => {
  const p = await newPipeline("Collaboration"), d = await newDeal(p);
  const path = `/opportunities/${d.id}/members/${repId}`;
  assert.equal((await api("put", path).send({ role: "VIEWER" })).status, 204);
  assert.equal((await api("get", `/opportunities/${d.id}`, rep)).status, 200);
  assert.equal((await api("patch", `/opportunities/${d.id}/stage`, rep).send({ stageId: p.stages[1].id, version: 0 })).status, 404);
  assert.equal((await api("put", path).send({ role: "COLLABORATOR" })).status, 204);
  assert.equal((await api("put", path).send({ role: "COLLABORATOR" })).status, 204);
  assert.equal((await api("get", `/opportunities/${d.id}/members`)).body.data.records.length, 1);
  assert.equal((await api("patch", `/opportunities/${d.id}/stage`, rep).send({ stageId: p.stages[1].id, version: 0 })).status, 200);
  assert.equal((await api("delete", path, rep)).status, 403);
  assert.equal((await api("delete", path)).status, 204);
  assert.equal((await api("get", `/opportunities/${d.id}`, rep)).status, 404);
});
test("activities require one writable target and hide unauthorized records", async () => {
  const input = { kind: "CALL", subject: "Synthetic call" };
  assert.equal((await api("post", "/activities").send(input)).status, 400);
  assert.equal((await api("post", "/activities").send({ ...input, contactId: foreignId })).status, 404);
  assert.equal((await api("post", "/activities", rep).send({ ...input, contactId })).status, 404);
  assert.equal((await api("post", "/activities").send({ ...input, contactId })).status, 201);
  const r = await api("get", `/activities?contactId=${contactId}`, rep); assert.equal(r.status, 200); assert.equal(r.body.data.records.length, 1);
  assert.equal((await api("get", `/activities?contactId=${contactId}`, foreign)).status, 404);
});
test("task assignment requires target visibility and authorized assignee", async () => {
  const p = await newPipeline("Tasks"), d = await newDeal(p);
  assert.equal((await api("post", "/tasks").send({ title: "Private follow-up", opportunityId: d.id, assigneeId: repId })).status, 404);
  const r = await api("post", "/tasks").send({ title: "Shared follow-up", contactId, assigneeId: repId }); assert.equal(r.status, 201);
  const list = await api("get", "/tasks", rep); assert.equal(list.status, 200); assert.ok(list.body.data.records.some((x: {id: string}) => x.id === r.body.data.id));
  assert.equal((await api("patch", `/tasks/${r.body.data.id}/status`, foreign).send({ expectedStatus: "OPEN", status: "COMPLETED" })).status, 404);
});
test("task status rejects stale and terminal transitions", async () => {
  const r = await api("post", "/tasks", rep).send({ title: "Personal follow-up" }); assert.equal(r.status, 201);
  const path = `/tasks/${r.body.data.id}/status`;
  assert.equal((await api("patch", path, rep).send({ expectedStatus: "OPEN", status: "IN_PROGRESS" })).status, 200);
  assert.equal((await api("patch", path, rep).send({ expectedStatus: "OPEN", status: "COMPLETED" })).status, 409);
  assert.equal((await api("patch", path, rep).send({ expectedStatus: "IN_PROGRESS", status: "COMPLETED" })).status, 200);
  assert.equal((await api("patch", path, rep).send({ expectedStatus: "COMPLETED", status: "OPEN" })).status, 409);
});
test("workflow changes create tenant-scoped audit events", async () => {
  const p = await newPipeline("Audit"), d = await newDeal(p);
  assert.equal((await api("patch", `/opportunities/${d.id}/stage`).send({ stageId: p.stages[3].id, version: 0 })).status, 200);
  const entries = await prisma.auditLog.findMany({ where: { organizationId: a, entityId: d.id, action: "STAGE_LOST" } }); assert.equal(entries.length, 1);
});
