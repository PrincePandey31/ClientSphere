import type {Session} from './contracts';
const root=(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5010').replace(/\/$/,'')+'/api/v1';
export class ApiError extends Error { constructor(public status:number,message:string){super(message);} }
async function request<T>(path:string,method:string,body?:unknown,token?:string):Promise<T>{
  const res=await fetch(root+path,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(res.status===204)return undefined as T;
  const json=await res.json().catch(()=>null);
  if(!res.ok||json?.success!==true)throw new ApiError(res.status,typeof json?.message==='string'?json.message:'Request failed');
  return json.data as T;
}
export async function signIn(organization:string,email:string,password:string){return request<Session>('/auth/login','POST',{organization,email,password});}
export function createClient(initial:Session,onExpired:()=>void){
  let session=initial;let pending:Promise<void>|null=null;let closed=false;
  async function renew(){if(closed)throw new ApiError(401,'Session ended');if(!pending){pending=request<Omit<Session,'user'>>('/auth/refresh','POST',{refreshToken:session.refreshToken}).then(next=>{session={...session,...next};}).catch(e=>{closed=true;onExpired();throw e;}).finally(()=>{pending=null;});}return pending;}
  async function call<T>(path:string,method='GET',body?:unknown):Promise<T>{if(closed)throw new ApiError(401,'Session ended');const token=session.accessToken;try{return await request<T>(path,method,body,token);}catch(e){if(!(e instanceof ApiError)||e.status!==401)throw e;if(session.accessToken===token)await renew();return request<T>(path,method,body,session.accessToken);}}
  return {call,async logout(){try{await call('/auth/logout','POST');}finally{closed=true;onExpired();}}};
}
export type Client=ReturnType<typeof createClient>;
