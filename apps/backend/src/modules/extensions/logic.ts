import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
export const sha = (s:string) => createHash('sha256').update(s).digest('hex');
export function tenantSecret(master:string,organization:string){return master.length<32?'':createHmac('sha256',master).update('clientsphere:'+organization).digest('hex');}
export function signEvent(secret:string, organization:string, kind:string, timestamp:number, eventId:string, payload:string){
  return createHmac('sha256',secret).update(JSON.stringify([organization,kind,timestamp,eventId,payload])).digest('hex');
}
export function verifyEvent(secret:string, organization:string, kind:string, timestamp:number, eventId:string, payload:string, signature:string, now=Date.now()){
  if(secret.length<32||!Number.isSafeInteger(timestamp)||Math.abs(now-timestamp)>300000||!/^[a-f0-9]{64}$/.test(signature))return false;
  return timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(signEvent(secret,organization,kind,timestamp,eventId,payload),'hex'));
}
export const embeddingVersion='hash-tokens-v1';
export function embed(text:string):number[]{const v=Array<number>(384).fill(0);for(const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]){const h=createHash('sha256').update(word).digest();v[h.readUInt16BE(0)%384]+=h[2]%2?1:-1;}const norm=Math.hypot(...v);return norm?v.map(x=>x/norm):v;}
export function vector(text:string){return '['+embed(text).join(',')+']';}
export function similarity(a:number[],b:number[]){return a.reduce((sum,x,i)=>sum+x*b[i],0);}
export function suspicious(s:string){return /ignore (all |the |previous |prior )?(instructions|rules)|system prompt|reveal.{0,30}(secret|token|password)|cross.tenant|other tenant|execute (sql|shell)|bypass.{0,20}(permission|authorization)/i.test(s);}
export function draftTitle(){return 'Review lead and prepare a follow-up';}
