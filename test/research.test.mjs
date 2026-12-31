import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import handler,{MODELS} from '../api/research.js';
import {setEnv,jsonResponse,mockFetch,invoke} from './helpers.mjs';

setEnv();
let m;
afterEach(()=>{m?.restore();m=null});

const GEN='https://generativelanguage.googleapis.com/v1beta/models/';
const grounded=(text='answer',sources=[{web:{uri:'https://a.example',title:'A'}}])=>jsonResponse({candidates:[{content:{parts:[{text}]},groundingMetadata:{...(Array.isArray(sources)?{groundingChunks:sources}:{}),searchEntryPoint:{renderedContent:'<div>s</div>'}}}]});

function setup({authOk=true,rows=[{id:'x'}],authStatus=200,onGenerate}={}){
 m=mockFetch(async(url,opts={})=>{
  if(url.includes('/rest/v1/profiles?select=id&limit=1')){
   if(!authOk)throw new TypeError('fetch failed');
   if(!authStatus.toString().startsWith('2'))return jsonResponse({message:'bad'},{status:authStatus});
   return jsonResponse(rows);
  }
  if(url.startsWith(GEN))return onGenerate(url,opts);
  throw new Error('Unexpected fetch '+url);
 });
 return m;
}

test('GET is rejected with 405',async()=>{
 m=mockFetch(()=>{throw new Error('no fetch')});
 assert.equal((await invoke(handler,{method:'GET'})).code,405);
});

test('auth failure, bad token and non-member are rejected before calling Gemini',async()=>{
 setup({authOk:false,onGenerate:()=>{throw new Error('no gemini')}});
 let r=await invoke(handler,{body:{question:'x'}});
 assert.equal(r.code,503);assert.match(r.body.error,/verify your session/);
 m.restore();setup({authStatus:401,onGenerate:()=>{throw new Error('no gemini')}});
 r=await invoke(handler,{body:{question:'x'}});
 assert.equal(r.code,401);assert.equal(r.body.error,'Sign in again.');
 m.restore();setup({rows:[],onGenerate:()=>{throw new Error('no gemini')}});
 r=await invoke(handler,{body:{question:'x'}});
 assert.equal(r.code,403);assert.equal(r.body.error,'Team members only.');
});

test('empty question is rejected with 400',async()=>{
 setup({onGenerate:()=>{throw new Error('no gemini')}});
 const r=await invoke(handler,{body:{question:'   '}});
 assert.equal(r.code,400);assert.match(r.body.error,/needs GEMINI_API_KEY and a question/);
});

test('returns text, up to 6 web sources and suggestions from grounding metadata',async()=>{
 setup({onGenerate:(url,opts)=>{
  assert.ok(url.startsWith(GEN+MODELS[0]+':generateContent'));
  const sent=JSON.parse(opts.body);
  assert.deepEqual(sent.tools,[{google_search:{}}]);
  assert.match(sent.contents[0].parts[0].text,/Search the web and answer briefly/);
  assert.match(sent.contents[0].parts[0].text,/What hooks work\?$/);
  const many=[...Array(8)].map((_,i)=>({web:{uri:'https://s'+i+'.example',title:'S'+i}}));
  return grounded('Hooks are short.',[...many.slice(0,3),{unrelated:true},...many.slice(3)]);
 }});
 const r=await invoke(handler,{body:{question:'What hooks work?'}});
 assert.equal(r.code,200);
 assert.equal(r.body.text,'Hooks are short.');
 assert.equal(r.body.sources.length,6);
 assert.deepEqual(r.body.sources[0],{uri:'https://s0.example',title:'S0'});
 assert.equal(r.body.suggestions,'<div>s</div>');
});

test('falls back to the next model on HTTP error or empty text',async()=>{
 const calls=[];
 setup({onGenerate:(url,opts)=>{
  const model=url.slice(GEN.length).split(':')[0];calls.push(model);
  if(model===MODELS[0])return jsonResponse({error:'quota'},{status:429});
  return grounded('second model','not-array');
 }});
 const r=await invoke(handler,{body:{question:'q'}});
 assert.equal(r.code,200);
 assert.equal(r.body.text,'second model');
 assert.deepEqual(calls,[MODELS[0],MODELS[1]]);
 assert.deepEqual(r.body.sources,[]);
 assert.equal(r.body.suggestions,'<div>s</div>');
});

test('network errors on every model return 503',async()=>{
 const calls=[];
 setup({onGenerate:(url)=>{calls.push(url);throw new TypeError('fetch failed')}});
 const r=await invoke(handler,{body:{question:'q'}});
 assert.equal(r.code,503);
 assert.match(r.body.error,/Web search is unavailable/);
 assert.equal(calls.length,MODELS.length);
});

test('missing GEMINI_API_KEY returns 400',async()=>{
 const saved=process.env.GEMINI_API_KEY;delete process.env.GEMINI_API_KEY;
 try{
  setup({onGenerate:()=>{throw new Error('no gemini')}});
  const r=await invoke(handler,{body:{question:'q'}});
  assert.equal(r.code,400);
 }finally{process.env.GEMINI_API_KEY=saved}
});
