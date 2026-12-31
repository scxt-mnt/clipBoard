import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import handler,{P} from '../api/chat.js';
import {setEnv,jsonResponse,mockFetch,invoke} from './helpers.mjs';

setEnv({GROQ_API_KEY:'groq'});
let m;
afterEach(()=>{m?.restore();m=null});

const body={messages:[{role:'user',content:'hi'}],tools:[]};
const geminiApi=P[0][0],groqApi=P[1][0];
const [g1,g2]=P[0][2], [q1,q2]=P[1][2];

// authOk: returns the Supabase auth/RLS response; provider calls go to onProvider.
function setup({authOk=true,rows=[{id:'x'}],authStatus=200,onProvider,env={}}={}){
 if(!process.env.GEMINI_API_KEY)process.env.GEMINI_API_KEY='gem';
 for(const [k,v] of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
 m=mockFetch(async(url,opts={})=>{
  if(url.includes('/rest/v1/profiles?select=id&limit=1')){
   if(authOk===false)throw new TypeError('fetch failed');
   if(!authStatus.toString().startsWith('2'))return jsonResponse({message:'bad'},{status:authStatus});
   const h=opts.headers||{};
   if(!h.apikey||!h.Authorization)return jsonResponse({message:'missing headers'},{status:401});
   return jsonResponse(rows);
  }
  if(url===geminiApi||url===groqApi)return onProvider(url,opts);
  throw new Error('Unexpected fetch '+url);
 });
 return m;
}
const reply=(model,{text='ok',calls=null}={})=>jsonResponse({model,choices:[{message:{content:text,tool_calls:calls}}]});
const hang=opts=>new Promise((_,reject)=>{
 if(opts.signal?.aborted)return reject(Object.assign(new Error('aborted'),{name:'AbortError'}));
 opts.signal?.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'})));
});

test('GET is rejected with 405',async()=>{
 m=mockFetch(()=>{throw new Error('no fetch')});
 const r=await invoke(handler,{method:'GET'});
 assert.equal(r.code,405);
});

test('missing configuration returns 503 before any call',async()=>{
 m=mockFetch(()=>{throw new Error('no fetch')});
 const saved={u:process.env.VITE_SUPABASE_URL};delete process.env.VITE_SUPABASE_URL;
 try{const r=await invoke(handler,{body});assert.equal(r.code,503);assert.match(r.body.error,/not configured/)}finally{process.env.VITE_SUPABASE_URL=saved.u}
});

test('auth network failure returns 503; invalid token 401; non-member 403',async()=>{
 setup({authOk:false});
 let r=await invoke(handler,{body});
 assert.equal(r.code,503);assert.match(r.body.error,/verify your session/);
 m.restore();
 setup({authStatus:401});
 r=await invoke(handler,{body});
 assert.equal(r.code,401);assert.equal(r.body.error,'Sign in again.');
 m.restore();
 setup({rows:[]});
 r=await invoke(handler,{body});
 assert.equal(r.code,403);assert.equal(r.body.error,'Team members only.');
});

test('rejects non-array messages and oversized bodies',async()=>{
 setup({onProvider:()=>{throw new Error('should not call provider')}});
 let r=await invoke(handler,{body:{messages:'hi'}});
 assert.equal(r.code,400);assert.equal(r.body.error,'Request too large.');
 r=await invoke(handler,{body:{messages:[{role:'user',content:'x'.repeat(160000)}]}});
 assert.equal(r.code,400);
});

test('race: fastest provider answers first and slower provider is aborted',async()=>{
 let groqSignal;
 setup({onProvider:(url,opts)=>{
  const {model}=JSON.parse(opts.body);
  if(url===geminiApi)return reply(model,{text:'from gemini',calls:[{id:'t1'}]});
  groqSignal=opts.signal;return hang(opts);
 }});
 const r=await invoke(handler,{body});
 assert.equal(r.code,200);
 assert.deepEqual(r.body,{model:g1,text:'from gemini',calls:[{id:'t1'}]});
 assert.equal(groqSignal.aborted,true);
 const call=m.calls.find(x=>x.url===geminiApi);
 const sent=JSON.parse(call.opts.body);
 assert.equal(sent.model,g1);assert.equal(sent.reasoning_effort,'low');assert.deepEqual(sent.messages,body.messages);
 assert.equal(call.opts.headers.Authorization,'Bearer gem');
});

test('falls back to Groq when Gemini fails',async()=>{
 setup({onProvider:(url,opts)=>{
  const {model}=JSON.parse(opts.body);
  if(url===geminiApi)return jsonResponse({error:'overloaded'},{status:503});
  return reply(model,{text:'from groq'});
 }});
 const r=await invoke(handler,{body});
 assert.equal(r.code,200);
 assert.deepEqual(r.body,{model:q1,text:'from groq',calls:[]});
});

test('second-choice models are tried when first-choice models fail',async()=>{
 const seen=[];
 setup({onProvider:(url,opts)=>{
  const {model}=JSON.parse(opts.body);seen.push(model);
  if(model===g1||model===q1)return jsonResponse({error:'down'},{status:500});
  return reply(model,{text:'second choice'});
 }});
 const r=await invoke(handler,{body});
 assert.equal(r.code,200);
 assert.equal(r.body.model,g2);
 assert.ok(seen.includes(q1)&&seen.includes(g2));
});

test('empty content with no tool calls counts as failure and all-fail returns 503',async()=>{
 let n=0;
 setup({onProvider:(url,opts)=>{n++;const {model}=JSON.parse(opts.body);return reply(model,{text:'',calls:null})}});
 const r=await invoke(handler,{body});
 assert.equal(r.code,503);
 assert.match(r.body.error,/No AI model is available/);
 assert.equal(n,4);
});

test('providers without API keys are skipped',async()=>{
 const savedGroq=process.env.GROQ_API_KEY;delete process.env.GROQ_API_KEY;
 try{
  setup({onProvider:(url,opts)=>{const {model}=JSON.parse(opts.body);return reply(model,{text:'gemini only'})}});
  assert.equal(process.env.GROQ_API_KEY,undefined);
  const r=await invoke(handler,{body});
  assert.equal(r.code,200);assert.equal(r.body.model,g1);
  assert.equal(m.calls.filter(x=>x.url===groqApi).length,0);
 }finally{process.env.GROQ_API_KEY=savedGroq}
});
