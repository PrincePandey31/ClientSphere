export type Role = 'CRM_ADMIN'|'SALES_MANAGER'|'SALES_REP'|'MARKETING'|'SUPPORT';
export type User = {id:string; name:string; email:string; role:Role; organizationId:string};
export type Session = {user:User; accessToken:string; refreshToken:string; expiresIn:number};
export type RecordRow = {id:string; version?:number; name?:string; title?:string; email?:string|null; phone?:string|null; source?:string|null; status?:string; score?:number; jobTitle?:string|null; domain?:string|null; industry?:string|null; amount?:string; currency?:string; stageId?:string; pipelineId?:string; expectedCloseAt?:string|null; dueAt?:string|null; subject?:string; kind?:string; body?:string; occurredAt?:string};
export type Page<T> = {records:T[]; limit:number; offset:number; hasMore:boolean};
export type Stage = {id:string; name:string; kind:'OPEN'|'WON'|'LOST'; probability:number};
export type Pipeline = {id:string; name:string; stages:Stage[]};
export type Board = {name:string; columns:{stage:Stage; records:RecordRow[]; hasMore:boolean}[]};
export type Summary = {opportunityCount:number; leadCount:number; asOf:string; currencies:{currency:string; openValue:string; weightedOpenValue:string; horizonWeightedValue:string; wonValue:string; winRatePct:number|null; velocityPerDay:string|null; openCount:number; wonCount:number; lostCount:number}[]; leadStatusCounts:Record<string,number>; priorities:{id:string; score:number; status:string}[]};
export type ImportReport = {total:number; valid:number; imported:number; notImported?:number; records?:{row:number;name:string;email:string;score:number}[];issues:{row:number;code:string}[]};
export type Section = 'Overview'|'Leads'|'Contacts'|'Companies'|'Pipeline'|'Activities'|'Tasks'|'Imports'|'Automation'|'Integrations'|'Assistant';
export const sales = (r:Role) => ['CRM_ADMIN','SALES_MANAGER','SALES_REP'].includes(r);
function baseSections(role:Role):Section[] { return role==='CRM_ADMIN' ? ['Overview','Leads','Contacts','Companies','Pipeline','Activities','Tasks','Imports','Automation'] : sales(role) ? ['Overview','Leads','Contacts','Companies','Pipeline','Activities','Tasks','Imports'] : role==='MARKETING' ? ['Overview','Leads','Contacts','Companies','Imports'] : ['Overview','Contacts','Companies']; }
export function canEdit(role:Role, section:Section) { return sales(role) || (role==='MARKETING' && ['Leads','Imports'].includes(section)); }
export function listPath(resource:string, offset:number, q?:string) {const params=new URLSearchParams({limit:'25',offset:String(offset)}); if(q)params.set('q',q);return `/crm/${resource}?${params}`;}
export function money(value:string|undefined,currency:string|undefined) {if(value===undefined)return '—';try{return new Intl.NumberFormat('en-IN',{style:'currency',currency:currency||'INR',maximumFractionDigits:2}).format(Number(value));}catch{return `${currency||''} ${value}`;}}

export function sections(role:Role):Section[] {const items=baseSections(role);return role==='CRM_ADMIN'?[...items,'Integrations','Assistant']:role==='SUPPORT'?items:[...items,'Assistant'];}
