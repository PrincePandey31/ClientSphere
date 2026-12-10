import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { prisma } from "../../src/config/database.js";
import { redis } from "../../src/config/redis.js";
import { app } from "../../src/app.js";
import { hashPassword } from "../../src/modules/auth/password.js";

const path = "/api/v1/crm/analytics/summary";
const password = "Synthetic-Analytics-Password-2026";
let admin: string, rep: string, support: string, orgA: string, orgB: string, repId: string, adminId: string, priorityId: string;
const get = (token: string, query = "") => request(app).get(path + query).set("Authorization", `Bearer ${token}`);
before(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "55440" || !/^\/clientsphere_p8_[a-f0-9]{12}$/.test(url.pathname)) throw new Error("Use scripts/phase08/test-isolated.ps1 only");
  const hash = await hashPassword(password);
  orgA = (await prisma.organization.create({data:{name:"Analytics A",slug:"analytics-a"}})).id;
  orgB = (await prisma.organization.create({data:{name:"Analytics B",slug:"analytics-b"}})).id;
  const user = (organizationId: string, name: string, role: "CRM_ADMIN"|"SALES_REP"|"SUPPORT") => prisma.user.create({data:{organizationId,name,email:`${name}@example.test`,emailNormalized:`${name}@example.test`,passwordHash:hash,role}});
  adminId=(await user(orgA,"admin","CRM_ADMIN")).id;
  repId=(await user(orgA,"rep","SALES_REP")).id;
  await user(orgA,"support","SUPPORT"); const foreign=(await user(orgB,"foreign","CRM_ADMIN")).id;
  for (const [organizationId, ownerId, amount] of [[orgA,repId,"1000"],[orgB,foreign,"999999"]]) {
    const p=await prisma.pipeline.create({data:{organizationId,name:"Test pipeline"}});
    const s=await prisma.pipelineStage.create({data:{organizationId,pipelineId:p.id,name:"Open",kind:"OPEN",position:0,probability:40}});
    await prisma.opportunity.create({data:{organizationId,ownerId,pipelineId:p.id,stageId:s.id,title:"Test deal",amount,currency:"INR",expectedCloseAt:new Date(Date.now()+86400000)}});
  }
  priorityId=(await prisma.lead.create({data:{organizationId:orgA,ownerId:repId,name:"Rep lead",score:90}})).id;
  await prisma.lead.create({data:{organizationId:orgA,ownerId:adminId,name:"Admin lead",score:80}});
  await prisma.lead.create({data:{organizationId:orgB,ownerId:foreign,name:"Foreign lead",score:100}});
  async function login(name:string) { const r=await request(app).post("/api/v1/auth/login").send({organization:"analytics-a",email:`${name}@example.test`,password}); assert.equal(r.status,200); return r.body.data.accessToken as string; }
  admin=await login("admin"); rep=await login("rep"); support=await login("support");
});
after(async()=>{redis.disconnect();await prisma.$disconnect();});
test("authentication and role required",async()=>{assert.equal((await request(app).get(path)).status,401);assert.equal((await get(support)).status,403);});
test("admin summary excludes foreign tenant and uses actual calculation",async()=>{const r=await get(admin);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.data.opportunityCount,1);assert.equal(r.body.data.leadCount,2);assert.equal(r.body.data.currencies[0].weightedOpenValue,"400.00");});
test("representative sees only authorized leads",async()=>{const r=await get(rep);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.data.leadCount,1);assert.equal(r.body.data.priorities[0].id,priorityId);});
test("invalid horizon is rejected",async()=>{assert.equal((await get(admin,"?horizonDays=0")).status,400);});
test("provider outage fails safely",async()=>{const f=mock.method(globalThis,"fetch",async()=>{throw new Error("offline");});try{assert.equal((await get(admin)).status,503);}finally{f.mock.restore();}});
test("malformed response rejected",async()=>{const f=mock.method(globalThis,"fetch",async()=>new Response(JSON.stringify({version:"sales-v1"}),{status:200}));try{assert.equal((await get(admin)).status,502);}finally{f.mock.restore();}});
