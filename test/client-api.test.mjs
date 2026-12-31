import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {postJson} from '../src/post.js';
import {mockFetch,jsonResponse} from './helpers.mjs';

let m;
afterEach(()=>{m?.restore();m=null});
const session=async()=>'tok-123';

test('sends JSON POST with bearer token and returns parsed JSON',async()=>{
 let seen;
 m=mockFetch(async(url,opts)=>{seen={url,opts};return jsonResponse({ok:true,value:42})});
 const out=await postJson('/api/x',{a:1},{session,timeout:1000});
 assert.deepEqual(out,{ok:true,value:42});
 assert.equal(seen.url,'/api/x');
 assert.equal(seen.opts.method,'POST');
 assert.equal(seen.opts.headers.Authorization,'Bearer tok-123');
 assert.equal(seen.opts.headers['Content-Type'],'application/json');
 assert.equal(seen.opts.body,'{"a":1}');
});

test('missing session stops before fetch',async()=>{
 m=mockFetch(()=>{throw new Error('no fetch expected')});
 await assert.rejects(postJson('/api/x',{},{session:async()=>{throw new Error('Sign in again.')}}),/Sign in again\./);
});

test('server error message is surfaced; non-JSON error uses fallback text',async()=>{
 m=mockFetch(()=>jsonResponse({error:'Review failed. Try again.'},{status:500}));
 await assert.rejects(postJson('/api/x',{},{session}),/Review failed\. Try again\./);
 m.restore();
 m=mockFetch(()=>Promise.resolve(new Response('<html>bad gateway</html>',{status:502,headers:{'Content-Type':'text/html'}})));
 await assert.rejects(postJson('/api/x',{},{session}),/The server did not answer\./);
});

test('network failure becomes a friendly connection message',async()=>{
 m=mockFetch(()=>{throw new TypeError('Failed to fetch')});
 await assert.rejects(postJson('/api/x',{},{session}),/Could not reach the server/);
});

test('timeout aborts the request and reports the custom timeout message',async()=>{
 let aborted=false;
 m=mockFetch((url,opts)=>new Promise((_,reject)=>{
  opts.signal.addEventListener('abort',()=>{aborted=true;reject(Object.assign(new Error('aborted'),{name:'AbortError'}))});
 }));
 await assert.rejects(postJson('/api/x',{},{session,timeout:15,timeoutMessage:'Too slow.'}),/Too slow\./);
 assert.equal(aborted,true);
});

test('external abort before or during request reports Cancelled.',async()=>{
 m=mockFetch((url,opts)=>new Promise((_,reject)=>{
  if(opts.signal.aborted)return reject(Object.assign(new Error('aborted'),{name:'AbortError'}));
  opts.signal.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'})));
 }));
 const pre=new AbortController();pre.abort();
 await assert.rejects(postJson('/api/x',{},{session,signal:pre.signal}),/Cancelled\./);
 const during=new AbortController();
 const p=postJson('/api/x',{},{session,signal:during.signal,timeout:5000});
 during.abort();
 await assert.rejects(p,/Cancelled\./);
});
