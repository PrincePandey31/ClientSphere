import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { app } from "../../src/app.js";
import { prisma } from "../../src/config/database.js";
import { hashPassword } from "../../src/modules/auth/password.js";
import { canAccess, type Actor } from "../../src/modules/auth/policy.js";
import { redis } from "../../src/config/redis.js";

const password = "Synthetic-Password-2026";
let orgA: string, orgB: string, admin: string, rep: string, outsider: string, contact: string, foreignContact: string, teamId: string;
let marketing: string, opportunity: string;
const login = (email: string, organization = "security-a", value = password) => request(app).post("/api/v1/auth/login").send({ email, organization, password: value });
const bearer = (token: string) => `Bearer ${token}`;

before(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "55440" || !/^\/clientsphere_p4_[a-f0-9]{12}$/.test(url.pathname)) throw new Error("Run tests using scripts/phase04/test-isolated.ps1 only.");
  const hash = await hashPassword(password);
  const a = await prisma.organization.create({ data: { name: "Security A", slug: "security-a" } });
  const b = await prisma.organization.create({ data: { name: "Security B", slug: "security-b" } });
  orgA = a.id; orgB = b.id;
  const create = (organizationId: string, label: string, role: "CRM_ADMIN" | "SALES_REP" | "MARKETING") => prisma.user.create({ data: { organizationId, name: label, email: `${label}@example.test`, emailNormalized: `${label}@example.test`, role, passwordHash: hash } });
  admin = (await create(orgA, "admin", "CRM_ADMIN")).id;
  rep = (await create(orgA, "rep", "SALES_REP")).id;
  marketing = (await create(orgA, "marketing", "MARKETING")).id;
  outsider = (await create(orgB, "outsider", "CRM_ADMIN")).id;
  teamId = (await prisma.team.create({ data: { organizationId: orgA, name: "Team A" } })).id;
  await prisma.teamMember.createMany({ data: [{ organizationId: orgA, teamId, userId: rep }, { organizationId: orgA, teamId, userId: marketing }] });
  contact = (await prisma.contact.create({ data: { organizationId: orgA, name: "Shared Contact", ownerId: admin, teamId, phone: "0000000000" } })).id;
  foreignContact = (await prisma.contact.create({ data: { organizationId: orgB, name: "Foreign Contact", ownerId: outsider } })).id;
  const pipeline = await prisma.pipeline.create({ data: { organizationId: orgA, name: "Sales" } });
  const stage = await prisma.pipelineStage.create({ data: { organizationId: orgA, pipelineId: pipeline.id, name: "New", position: 0 } });
  opportunity = (await prisma.opportunity.create({ data: { organizationId: orgA, title: "Shared Deal", ownerId: admin, pipelineId: pipeline.id, stageId: stage.id } })).id;
  await prisma.opportunityMember.create({ data: { organizationId: orgA, opportunityId: opportunity, userId: rep, role: "VIEWER" } });
});
after(async () => { redis.disconnect(); await prisma.$disconnect(); });

test("unauthenticated and forged access are rejected", async () => {
  assert.equal((await request(app).get("/api/v1/auth/me")).status, 401);
  assert.equal((await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer forged")).status, 401);
});
test("login validates inputs and rejects incorrect credentials", async () => {
  assert.equal((await request(app).post("/api/v1/auth/login").send({})).status, 400);
  assert.equal((await login("rep@example.test", "security-a", "incorrect")).status, 401);
  assert.equal((await login("rep@example.test", "security-b")).status, 401);
});
test("login returns scoped access and no password hash", async () => {
  const response = await login("rep@example.test");
  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.organizationId, orgA);
  assert.ok(!JSON.stringify(response.body).includes("passwordHash"));
  const me = await request(app).get("/api/v1/auth/me").set("Authorization", bearer(response.body.data.accessToken));
  assert.equal(me.status, 200); assert.equal(me.body.data.id, rep);
});
test("refresh rotates tokens and replay revokes the session", async () => {
  const initial = (await login("rep@example.test")).body.data;
  const rotated = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: initial.refreshToken });
  assert.equal(rotated.status, 200); assert.notEqual(rotated.body.data.refreshToken, initial.refreshToken);
  assert.equal((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: initial.refreshToken })).status, 401);
  assert.equal((await request(app).get("/api/v1/auth/me").set("Authorization", bearer(rotated.body.data.accessToken))).status, 401);
});
test("logout revokes access immediately", async () => {
  const session = (await login("admin@example.test")).body.data;
  assert.equal((await request(app).post("/api/v1/auth/logout").set("Authorization", bearer(session.accessToken))).status, 204);
  assert.equal((await request(app).get("/api/v1/auth/me").set("Authorization", bearer(session.accessToken))).status, 401);
});
test("team access works but cross tenant contact is hidden", async () => {
  const session = (await login("rep@example.test")).body.data;
  const read = (id: string) => request(app).get(`/api/v1/crm/contacts/${id}`).set("Authorization", bearer(session.accessToken));
  assert.equal((await read(contact)).status, 200);
  assert.equal((await read(foreignContact)).status, 404);
  await prisma.teamMember.deleteMany({ where: { organizationId: orgA, userId: rep } });
  assert.equal((await read(contact)).status, 404);
});
test("marketing response omits restricted phone field", async () => {
  const session = (await login("marketing@example.test")).body.data;
  const response = await request(app).get(`/api/v1/crm/contacts/${contact}`).set("Authorization", bearer(session.accessToken));
  assert.equal(response.status, 200); assert.equal(response.body.data.phone, undefined);
});
test("only admin can register users and read audit", async () => {
  const repToken = (await login("rep@example.test")).body.data.accessToken;
  const adminToken = (await login("admin@example.test")).body.data.accessToken;
  const data = { name: "New User", email: "new@example.test", password, role: "SUPPORT" };
  const register = (token: string, body: unknown) => request(app).post("/api/v1/auth/register").set("Authorization", bearer(token)).send(body);
  assert.equal((await register(repToken, data)).status, 403);
  assert.equal((await register(adminToken, { ...data, organizationId: orgB })).status, 400);
  assert.equal((await register(adminToken, data)).status, 201);
  assert.equal((await register(adminToken, data)).status, 409);
  assert.equal((await request(app).get("/api/v1/crm/audit").set("Authorization", bearer(repToken))).status, 403);
  const audit = await request(app).get("/api/v1/crm/audit").set("Authorization", bearer(adminToken));
  assert.equal(audit.status, 200); assert.ok(audit.body.data.records.some((r: { action: string }) => r.action === "USER_CREATED"));
});
test("opportunity collaborator and viewer have distinct write permissions", () => {
  const actor: Actor = { id: rep, organizationId: orgA, role: "SALES_REP", teamIds: [] };
  const record = { organizationId: orgA, ownerId: admin, teamId: null, members: [{ userId: rep, role: "VIEWER" as const }] };
  assert.equal(canAccess(actor, "opportunity", record), true);
  assert.equal(canAccess(actor, "opportunity", record, true), false);
  assert.equal(canAccess(actor, "opportunity", { ...record, members: [{ userId: rep, role: "COLLABORATOR" }] }, true), true);
  assert.equal(canAccess(actor, "opportunity", { ...record, organizationId: orgB }), false);
});
test("opportunity viewer can read explicitly shared deal; other tenant cannot", async () => {
  const token = (await login("rep@example.test")).body.data.accessToken;
  const other = (await login("outsider@example.test", "security-b")).body.data.accessToken;
  const read = (value: string) => request(app).get(`/api/v1/crm/opportunities/${opportunity}`).set("Authorization", bearer(value));
  assert.equal((await read(token)).status, 200);
  assert.equal((await read(other)).status, 404);
});
test("disabled users lose access with an existing token", async () => {
  const token = (await login("rep@example.test")).body.data.accessToken;
  await prisma.user.update({ where: { id: rep }, data: { isActive: false } });
  assert.equal((await request(app).get("/api/v1/auth/me").set("Authorization", bearer(token))).status, 401);
});
