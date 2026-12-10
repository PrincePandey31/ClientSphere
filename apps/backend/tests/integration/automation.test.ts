import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {app} from '../../src/app.js';
import {prisma} from '../../src/config/database.js';
import {redis} from '../../src/config/redis.js';
import {hashPassword} from '../../src/modules/auth/password.js';
import {discover,execute} from '../../src/modules/automation/engine.js';
let org:string,adminId:string,admin:string,rep:string,other:string;
const path='/api/v1/crm/automation';
const auth=(token:string)=>`Bearer ${token}`;
const body={name:'Follow up',trigger:'LEAD_CREATED',minValue:0,taskTitle:'Call customer',delaySeconds:0};
before(async()=>{
 const u=new URL(process.env.DATABASE_URL||'');if(!['localhost','127.0.0.1'].includes(u.hostname)||u.port!=='55440'||!/^\/clientsphere_p10_[a-f0-9]{12}$/.test(u.pathname))throw new Error('Use isolated test script');
 const password='Synthetic-CRM-Password-2026',passwordHash=await hashPassword(password);
 org=(await prisma.organization.create({data:{name:'Automation A',slug:'automation-a'}})).id;
 const b=(await prisma.organization.create({data:{name:'Automation B',slug:'automation-b'}})).id;
 async function user(organizationId:string,organization:string,label:string,role:'CRM_ADMIN'|'SALES_REP'){
 const email=`${label}@example.test`;const row=await prisma.user.create({data:{organizationId,name:label,email,emailNormalized:email,role,passwordHash}});
 const r=await request(app).post('/api/v1/auth/login').send({organization,email,password});assert.equal(r.status,200);return {id:row.id,token:r.body.data.accessToken as string};}
 const a=await user(org,'automation-a','admin','CRM_ADMIN');adminId=a.id;admin=a.token;rep=(await user(org,'automation-a','rep','SALES_REP')).token;other=(await user(b,'automation-b','other','CRM_ADMIN')).token;
});
after(async()=>{redis.disconnect();await prisma.$disconnect();});
async function rule(name:string,overrides:Record<string,unknown>={}){const r=await request(app).post(path+'/rules').set('Authorization',auth(admin)).send({...body,name,...overrides});assert.equal(r.status,201,JSON.stringify(r.body));return r.body.data.id as string;}
async function lead(name:string){const r=await request(app).post('/api/v1/crm/leads').set('Authorization',auth(admin)).send({name});assert.equal(r.status,201);return r.body.data.id as string;}
async function runFor(ruleId:string,leadId:string){await discover(ruleId);return prisma.automationExecution.findFirstOrThrow({where:{ruleId,event:{entityId:leadId}}});}
test('rules are admin-only, validated, and tenant-scoped',async()=>{assert.equal((await request(app).post(path+'/rules').send(body)).status,401);assert.equal((await request(app).post(path+'/rules').set('Authorization',auth(rep)).send(body)).status,403);assert.equal((await request(app).post(path+'/rules').set('Authorization',auth(admin)).send({...body,delaySeconds:-1})).status,400);const id=await rule('Private rule');assert.equal((await request(app).patch(path+'/rules/'+id).set('Authorization',auth(other)).send({enabled:false})).status,404);assert.deepEqual((await request(app).get(path+'/rules').set('Authorization',auth(other))).body.data,[]);});
test('repeated discovery and concurrent execution create exactly one task',async()=>{const id=await rule('Idempotency');const leadId=await lead('One task');const run=await runFor(id,leadId);await discover(id);await Promise.all([execute(run.id),execute(run.id)]);await execute(run.id);const result=await prisma.automationExecution.findUniqueOrThrow({where:{id:run.id}});assert.equal(result.status,'SUCCEEDED');assert.equal(await prisma.task.count({where:{organizationId:org,leadId,title:body.taskTitle}}),1);assert.equal(await prisma.automationExecution.count({where:{ruleId:id,eventId:run.eventId}}),1);assert.equal((await prisma.task.findUniqueOrThrow({where:{id:result.taskId!}})).assigneeId,adminId);});
test('unmatched conditions skip; delayed jobs cannot execute early',async()=>{const id=await rule('Minimum score',{minValue:100});const l=await lead('Low score');const run=await runFor(id,l);await execute(run.id);assert.equal((await prisma.automationExecution.findUniqueOrThrow({where:{id:run.id}})).status,'SKIPPED');const delayed=await rule('Delayed',{delaySeconds:3600});const d=await runFor(delayed,await lead('Delayed lead'));await execute(d.id);assert.equal((await prisma.automationExecution.findUniqueOrThrow({where:{id:d.id}})).status,'PENDING');});
test('disabled rules skip pending actions and successful runs cannot retry',async()=>{const id=await rule('Disable');const run=await runFor(id,await lead('Disable lead'));assert.equal((await request(app).patch(path+'/rules/'+id).set('Authorization',auth(admin)).send({enabled:false})).status,200);await execute(run.id);assert.equal((await prisma.automationExecution.findUniqueOrThrow({where:{id:run.id}})).status,'SKIPPED');assert.equal((await request(app).post(path+'/executions/'+run.id+'/retry').set('Authorization',auth(admin))).status,409);});
test('failed runs allow controlled retry without creating a duplicate',async()=>{const id=await rule('Recovery');const run=await runFor(id,await lead('Retry lead'));await prisma.automationExecution.update({where:{id:run.id},data:{status:'FAILED',attempts:3,reason:'ACTION_FAILED'}});assert.equal((await request(app).post(path+'/executions/'+run.id+'/retry').set('Authorization',auth(other))).status,404);assert.equal((await request(app).post(path+'/executions/'+run.id+'/retry').set('Authorization',auth(admin))).status,200);await execute(run.id);assert.equal((await prisma.automationExecution.findUniqueOrThrow({where:{id:run.id}})).status,'SUCCEEDED');});
