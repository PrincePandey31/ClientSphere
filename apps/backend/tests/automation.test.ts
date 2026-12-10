import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matches,retryDelay,triggers,maxAttempts} from '../src/modules/automation/rules.js';
test('threshold is inclusive and eligibility required',()=>{assert.equal(matches(80,80,true),true);assert.equal(matches(79,80,true),false);assert.equal(matches(100,0,false),false);});
test('only CRM lead and opportunity events trigger automation',()=>{assert.equal(Object.keys(triggers).length,4);assert.ok(Object.values(triggers).every(t=>['Lead','Opportunity'].includes(t.entityType)));});
test('retry backoff is bounded',()=>{assert.equal(maxAttempts,3);assert.equal(retryDelay(1),5000);assert.equal(retryDelay(2),10000);assert.equal(retryDelay(20),60000);});
