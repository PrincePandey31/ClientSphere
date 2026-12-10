import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { prisma } from "../../src/config/database.js";
import { redis } from "../../src/config/redis.js";
import { app } from "../../src/app.js";
import { hashPassword } from "../../src/modules/auth/password.js";

const path = "/api/v1/crm/imports/leads";
const csv = "name,email,phone,source\nAlice,ALICE@example.test,+91 0000000001,Website\nBob,bob@example.test,,\nDuplicate,alice@example.test,,\nInvalid,bad,,";
let orgA: string, orgB: string, actorId: string, admin: string, other: string, support: string;
const password = "Synthetic-Import-Password-2026";
const submit = (body: unknown, token = admin) => request(app).post(path).set("Authorization", `Bearer ${token}`).send(body);
before(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "55440" || !/^\/clientsphere_p7_[a-f0-9]{12}$/.test(url.pathname)) throw new Error("Use scripts/phase07/test-isolated.ps1 only");
  const hash = await hashPassword(password);
  orgA = (await prisma.organization.create({ data: {name:"Import A",slug:"import-a"} })).id;
  orgB = (await prisma.organization.create({ data: {name:"Import B",slug:"import-b"} })).id;
  const user = (organizationId: string, label: string, role: "CRM_ADMIN" | "SUPPORT") => prisma.user.create({data:{organizationId,name:label,email:`${label}@example.test`,emailNormalized:`${label}@example.test`,passwordHash:hash,role}});
  actorId = (await user(orgA,"admin","CRM_ADMIN")).id;
  await user(orgA,"support","SUPPORT"); await user(orgB,"other","CRM_ADMIN");
  async function login(label: string, organization: string) {
    const r = await request(app).post("/api/v1/auth/login").send({organization,email:`${label}@example.test`,password});
    assert.equal(r.status,200); return r.body.data.accessToken as string;
  }
  admin = await login("admin","import-a"); support = await login("support","import-a"); other = await login("other","import-b");
});
after(async () => { redis.disconnect(); await prisma.$disconnect(); });
test("unauthenticated and forbidden users cannot import", async () => {
  assert.equal((await request(app).post(path).send({csv})).status,401);
  assert.equal((await submit({csv},support)).status,403);
});
test("preview is read-only and reports validation and scoring", async () => {
  const r = await submit({csv}); assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal(r.body.data.valid,2); assert.equal(r.body.data.issues.length,2);
  assert.equal(r.body.data.records[0].score,100);
  assert.equal(await prisma.lead.count({where:{organizationId:orgA}}),0);
});
test("commit stores valid rows and corresponding audit events", async () => {
  const r = await submit({csv,mode:"commit"}); assert.equal(r.status,200,JSON.stringify(r.body)); assert.equal(r.body.data.imported,2);
  const leads = await prisma.lead.findMany({where:{organizationId:orgA}});
  assert.equal(leads.length,2); assert.ok(leads.every(l=>l.ownerId===actorId));
  assert.equal(await prisma.auditLog.count({where:{organizationId:orgA,action:"IMPORT",entityType:"Lead"}}),2);
});
test("repeated batch is safe and another tenant may import same email", async () => {
  const r = await submit({csv,mode:"commit"}); assert.equal(r.status,200); assert.equal(r.body.data.imported,0); assert.equal(r.body.data.notImported,2);
  const b = await submit({csv,mode:"commit"},other); assert.equal(b.status,200); assert.equal(b.body.data.imported,2);
  assert.equal(await prisma.lead.count({where:{organizationId:orgB}}),2);
});
test("concurrent imports cannot create duplicates", async () => {
  const body = {csv:"name,email\nConcurrent,race@example.test",mode:"commit"};
  const rs = await Promise.all([submit(body),submit(body)]);
  assert.ok(rs.every(r=>r.status===200)); assert.equal(rs.reduce((n,r)=>n+r.body.data.imported,0),1);
});
test("malformed file and invalid weights are rejected", async () => {
  assert.equal((await submit({csv:"bad,header\n1,2"})).status,400);
  assert.equal((await submit({csv,weights:{name:100,email:100}})).status,400);
});
test("processor outage fails closed without writing leads", async () => {
  const stub = mock.method(globalThis,"fetch",async()=>{throw new Error("offline");});
  try {
    const r = await submit({csv:"name,email\nOutage,outage@example.test",mode:"commit"});
    assert.equal(r.status,503); assert.equal(await prisma.lead.count({where:{organizationId:orgA,emailNormalized:"outage@example.test"}}),0);
  } finally { stub.mock.restore(); }
});
