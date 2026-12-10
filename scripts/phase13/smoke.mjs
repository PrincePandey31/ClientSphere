import assert from 'node:assert/strict';
const base=process.env.STACK_URL||'http://localhost:8091';
async function request(path, expected=200){const r=await fetch(base+path,{signal:AbortSignal.timeout(10000)});assert.equal(r.status,expected,path);console.log(`${path}: ${r.status}`);return r;}
const ready=await (await request('/ready')).json();assert.equal(ready.status,'ready');
await request('/health');
const html=await (await request('/')).text();assert.match(html,/ClientSphere/i);
const spec=await (await request('/api-docs/openapi.json')).json();assert.ok(spec.paths['/api/v1/auth/login']);
await request('/api/v1/crm/leads',401);
await request('/api/v1/crm/assistant/runs',401);
console.log('Gateway smoke checks passed');
