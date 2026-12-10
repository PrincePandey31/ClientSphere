import { writeFile } from "node:fs/promises";
import { Queue, Worker } from 'bullmq';
import { env } from '../../config/env.js';
import { prisma } from '../../config/database.js';
import { discover, execute } from './engine.js';
const url=new URL(env.REDIS_URL);
if(!['redis:','rediss:'].includes(url.protocol))throw new Error('Invalid Redis protocol');
const connection={host:url.hostname,port:Number(url.port||6379),db:Number(url.pathname.slice(1)||0),...(url.username?{username:decodeURIComponent(url.username)}:{}),...(url.password?{password:decodeURIComponent(url.password)}:{}),...(url.protocol==='rediss:'?{tls:{}}:{})};
const name='clientsphere-automation-v1';
const queue=new Queue<{id:string}>(name,{connection:{...connection,maxRetriesPerRequest:1,enableOfflineQueue:false}});
const worker=new Worker<{id:string}>(name,async job=>{if(job.name==='execute'&&typeof job.data.id==='string')await execute(job.data.id);},{connection:{...connection,maxRetriesPerRequest:null},concurrency:3});
queue.on('error',()=>console.error('Automation queue unavailable'));
worker.on('error',()=>console.error('Automation worker error'));
worker.on('failed',()=>console.error('Automation job failed; pending runs will be rediscovered'));
let stopped=false;
let cursor:string|undefined;
async function tick(){
  const rules=await prisma.automationRule.findMany({where:{enabled:true,...(cursor?{id:{gt:cursor}}:{})},orderBy:{id:'asc'},take:50,select:{id:true}});
  for(const r of rules)await discover(r.id);
  cursor=rules.length===50?rules[49].id:undefined;
  const pending=await prisma.automationExecution.findMany({where:{status:'PENDING',availableAt:{lte:new Date()}},orderBy:[{availableAt:'asc'},{id:'asc'}],take:100,select:{id:true}});
  for(const r of pending)await queue.add('execute',{id:r.id},{jobId:r.id,removeOnComplete:true,removeOnFail:true});
}
async function loop(){while(!stopped){try{await tick();if(process.env.NODE_ENV === "production") await writeFile("/tmp/clientsphere-worker.heartbeat",new Date().toISOString());}catch{console.error('Automation dispatch unavailable; retrying');}if(!stopped)await new Promise(resolve=>setTimeout(resolve,2000));}}
console.log('ClientSphere automation worker started');
const running=loop();
async function shutdown(){if(stopped)return;stopped=true;const timer=setTimeout(()=>process.exit(1),15000);timer.unref();await running;await worker.close();await queue.close();await prisma.$disconnect();clearTimeout(timer);}
process.once('SIGINT',()=>void shutdown());process.once('SIGTERM',()=>void shutdown());
