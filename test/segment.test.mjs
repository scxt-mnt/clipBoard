import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import handler,{MODELS,MAX_BYTES,validPath} from '../api/segment.js';
import {sanitizeSegments,analyzePrompt,refinePrompt,MIN_SEG,MAX_SEG,MAX_OUT} from '../lib/segment.js';
import {team,setEnv,mkToken,jsonResponse,bytesResponse,mockFetch,invoke} from './helpers.mjs';

setEnv();
let m;
afterEach(()=>{m?.restore();m=null});

const G='https://generativelanguage.googleapis.com';
const pid='p123abc456';
const path=`${team}/studio/${pid}/1700000000000-demo.mp4`;

const seg=(o={})=>({start:10,end:40,topic:'Pricing tips',title:'Why most demos fail',hook:'Stop opening with a product tour.',caption:'Most demos lose people in the first 5 seconds. Here is the fix.',hashtags:['#demos','product','Product'],why:'Concrete, contrarian and immediately useful.',...o});
const modelJson=o=>JSON.stringify({summary:'A talk about product demos.',segments:[seg()],...o});

// Configurable fetch mock for the Studio analysis pipeline.
function setup({authOk=true,rows=[{id:'x'}],authStatus=200,modelText=modelJson(),storage}={}) {
 const calls={urls:[],deleted:[],uploads:0,gen:[],cfgs:[],parts:null,prompts:[],storageAuth:null,uploadStatePolls:0};
 m=mockFetch(async(url,opts={})=>{
  calls.urls.push((opts.method||'GET')+' '+url);
  if(url.includes('/rest/v1/profiles?select=id&limit=1')){
   if(!authOk)throw new TypeError('fetch failed');
   if(!authStatus.toString().startsWith('2'))return jsonResponse({message:'bad'},{status:authStatus});
   const h=opts.headers||{};
   if(!h.apikey||!h.Authorization)return jsonResponse({message:'missing headers'},{status:401});
   return jsonResponse(rows);
  }
  if(url.startsWith(`${'https://supabase.example'}/storage/v1/object/authenticated/files/`)){
   calls.storageAuth=opts.headers?.Authorization;
   if(storage)return storage(url,opts);
   return bytesResponse(Buffer.from('FAKEVIDEO'),{'Content-Type':'video/mp4','Content-Length':'9'});
  }
  if(url===G+'/upload/v1beta/files'){calls.uploads++;return jsonResponse({},{headers:{'x-goog-upload-url':'https://upload.example/up'}})}
  if(url==='https://upload.example/up')return jsonResponse({file:{name:'files/f1',uri:'https://gemini/f1',state:'PROCESSING'}});
  if(url===G+'/v1beta/files/f1'&&(opts.method||'GET')==='GET'){calls.uploadStatePolls++;return jsonResponse({name:'files/f1',uri:'https://gemini/f1',state:'ACTIVE'})}
  if(url.startsWith(G+'/v1beta/files/')&&opts.method==='DELETE'){calls.deleted.push(url);return jsonResponse({})}
  if(url.startsWith(G+'/v1beta/models/')){
   const model=url.slice((G+'/v1beta/models/').length).split(':')[0],body=JSON.parse(opts.body);
   calls.gen.push({model,body});calls.cfgs.push(body.generationConfig);
   if(body.contents?.[0]?.parts){calls.parts=body.contents[0].parts;calls.prompts.push(body.contents[0].parts.at(-1).text)}
   const out=typeof modelText==='function'?modelText(model,body,calls.gen.length):modelText;
   if(out instanceof Response||(out&&typeof out.then==='function'))return out;
   return jsonResponse({candidates:[{content:{parts:[{text:out}]}}]});
  }
  throw new Error('Unexpected fetch '+(opts.method||'GET')+' '+url);
 });
 return calls;
}
const analyze=(body={path,title:'Demo talk',instruction:'Focus on pricing',duration:120})=>invoke(handler,{body});
const refine=(body={mode:'refine',title:'Demo talk',instruction:'Make hooks punchier',summary:'A talk about product demos.',segments:[seg()],duration:120})=>invoke(handler,{body});

test('lib: sanitizeSegments clamps, sorts, drops overlaps/short/unusable segments and cleans hashtags',()=>{
 const raw={summary:'  Summary text  ',segments:[
  seg({start:60,end:95,topic:'Second'}),
  seg({start:-5,end:20,topic:'First',hashtags:'#One, two three, #four! five six seven'}),
  seg({start:17,end:50,topic:'Overlap'}),
  seg({start:'x',end:10,topic:'NaN'}),
  seg({start:100,end:102,topic:'Too short'}),
  seg({start:200,end:400,topic:'Old'})
 ]};
 const out=sanitizeSegments(raw,{duration:95});
 assert.equal(out.summary,'Summary text');
 assert.deepEqual(out.segments.map(s=>[s.topic,s.start,s.end]),[['First',0,20],['Second',60,95]]);
 assert.deepEqual(out.segments[0].hashtags,['One','two','three','four','five']);
 assert.deepEqual(sanitizeSegments(raw,{duration:0}).segments.map(s=>[s.topic,s.start,s.end]),[['First',0,20],['Second',60,95],['Old',200,290]]);
 assert.equal(sanitizeSegments({segments:[seg({start:0,end:12})]},{duration:0}).segments.length,1); // MIN_SEG=4
 assert.equal(sanitizeSegments({segments:[seg({start:500,end:501})]},{duration:0}).segments.length,0);
 const many=Array.from({length:12},(_,i)=>seg({start:i*10,end:i*10+8}));
 assert.equal(sanitizeSegments({segments:many},{duration:200}).segments.length,MAX_OUT);
 assert.ok(MAX_SEG===90&&MIN_SEG===4);
});

test('lib: prompts include title, duration, instruction and JSON-only rules',()=>{
 const a=analyzePrompt({title:'My "talk"',instruction:'Skip the sponsor',duration:754});
 assert.match(a,/My talk/);assert.match(a,/about 754 seconds/);assert.match(a,/Skip the sponsor/);assert.match(a,/Return JSON only/);
 const r=refinePrompt({title:'T',instruction:'Drop segment 2',summary:'Sum',segments:[seg()],duration:120});
 assert.match(r,/Drop segment 2/);assert.match(r,/Pricing tips/);assert.match(r,/Current summary: Sum/);assert.match(r,/about 120 seconds/);
});

test('validPath accepts only team/studio/project/file paths',()=>{
 assert.equal(validPath(path),true);
 for(const bad of ['',`${team}/clips/abc/1-x.mp4`,`${team}/studio/${pid}/../x.mp4`,`${team}/studio/short/1-x.mp4`,`${team}/studio/${pid}/a/b.mp4`,'nope/studio/abcdef/1-x.mp4',`${team}/campaigns/${pid}/1-x.mp4`,`${team}/studio/${pid}/.hidden`])assert.equal(validPath(bad),false,bad);
});

test('GET is rejected with 405',async()=>{
 m=mockFetch(()=>{throw new Error('no fetch')});
 assert.equal((await invoke(handler,{method:'GET'})).code,405);
});

test('auth failures, invalid token and non-members stop before validation or model calls',async()=>{
 setup({authOk:false});
 let r=await analyze();
 assert.equal(r.code,503);assert.match(r.body.error,/verify your session/);
 m.restore();setup({authStatus:401});
 r=await analyze();assert.equal(r.code,401);assert.equal(r.body.error,'Sign in again.');
 m.restore();setup({rows:[]});
 r=await analyze();assert.equal(r.code,403);assert.equal(r.body.error,'Team members only.');
 assert.equal(m.calls.length,1);
});

test('missing GEMINI_API_KEY returns 503 for an authenticated member',async()=>{
 const saved=process.env.GEMINI_API_KEY;delete process.env.GEMINI_API_KEY;
 try{
  setup();
  const r=await analyze();
  assert.equal(r.code,503);assert.equal(r.body.error,'GEMINI_API_KEY is not set.');
  assert.equal(m.calls.length,1);
 }finally{process.env.GEMINI_API_KEY=saved}
});

test('bad analyze paths and bad refine payloads are rejected before storage or model calls',async()=>{
 setup();
 for(const bad of [{path:`${team}/clips/abc/1-x.mp4`},{path:`${team}/studio/${pid}/../secret.mp4`},{path:123},{path:'bad'},{path:null}]) {
  const r=await analyze(bad);
  assert.equal(r.code,400,bad.path);assert.equal(r.body.error,'Bad request.');
 }
 const noNote=await refine({mode:'refine',segments:[seg()]});
 assert.equal(noNote.code,400);assert.equal(noNote.body.error,'Describe what you want changed.');
 const noSeg=await refine({mode:'refine',instruction:'x',segments:[]});
 assert.equal(noSeg.code,400);assert.equal(noSeg.body.error,'Bad request.');
 const big=await refine({mode:'refine',instruction:'x',segments:Array.from({length:60},()=>({...seg(),junk:'x'.repeat(400)}))});
 assert.equal(big.code,400);assert.equal(big.body.error,'Bad request.');
 const badSeg=await refine({mode:'refine',instruction:'x',segments:[{start:'a'}]});
 assert.equal(badSeg.code,400);
 // only the auth preflight ran; no storage download and no model call
 assert.equal(m.calls.filter(c=>!c.url.includes('/rest/v1/profiles')).length,0);
});

test('analyze: downloads with the caller token, uploads + polls, applies schema, deletes upload, returns sanitized segments',async()=>{
 const text=JSON.stringify({summary:'  Two strong moments.  ',segments:[
  seg({start:60,end:95,topic:'Second',title:'Pricing mistake'}),
  seg({start:-5,end:20,topic:'First'}),
  seg({start:17,end:50,topic:'Overlap'}),
  seg({start:10,end:12,topic:'Short'})
 ]});
 const tok=mkToken();
 const c=setup({modelText:text});
 const r=await invoke(handler,{token:tok,body:{path,title:'Demo talk',instruction:'Focus on pricing',duration:120}});
 assert.equal(r.code,200);
 assert.equal(r.body.ok,true);
 assert.equal(r.body.summary,'Two strong moments.');
 assert.deepEqual(r.body.segments.map(s=>[s.topic,s.start,s.end]),[['First',0,20],['Second',60,95]]);
 assert.equal(r.body.duration,120);
 assert.equal(r.body.model,MODELS[0]);
 assert.equal(c.storageAuth,'Bearer '+tok);
 assert.equal(c.uploads,1);
 assert.equal(c.uploadStatePolls,1);
 assert.deepEqual(c.parts.map(p=>p.file_data?'file':p.inline_data?'inline':'text'),['file','text']);
 assert.equal(c.parts[0].file_data.mime_type,'video/mp4');
 assert.equal(c.parts[0].file_data.file_uri,'https://gemini/f1');
 assert.match(c.parts[1].text,/Demo talk/);assert.match(c.parts[1].text,/about 120 seconds/);assert.match(c.parts[1].text,/Focus on pricing/);
 assert.equal(c.cfgs[0].responseMimeType,'application/json');
 assert.equal(c.cfgs[0].responseSchema.type,'OBJECT');
 assert.equal(c.cfgs[0].responseSchema.properties.segments.type,'ARRAY');
 assert.equal(c.gen.length,1);assert.equal(c.gen[0].model,MODELS[0]);
 assert.deepEqual(c.deleted,[`${G}/v1beta/files/f1`]);
});

test('analyze: first model failing falls through to the second model and the next schema attempt',async()=>{
 const c=setup({modelText:(model,body,n)=>{
  if(n===1)return jsonResponse({error:'overloaded'},{status:503});
  if(n===2)return 'not json at all';
  return modelJson();
 }});
 const r=await analyze();
 assert.equal(r.code,200);
 assert.deepEqual(c.gen.map(g=>g.model),[MODELS[0],MODELS[1],MODELS[0]]);
 assert.ok(c.cfgs[0].responseSchema);assert.ok(c.cfgs[1].responseSchema);
 assert.equal(c.cfgs[2],undefined);
 assert.deepEqual(c.deleted,[`${G}/v1beta/files/f1`]);
});

test('analyze: over 200 MB by Content-Length is rejected with 413 before upload',async()=>{
 const c=setup({storage:()=>jsonResponse('',{headers:{'Content-Type':'video/mp4','Content-Length':String(MAX_BYTES+1)}})});
 const r=await analyze();
 assert.equal(r.code,413);assert.match(r.body.error,/over 200 MB/);
 assert.equal(c.uploads,0);assert.equal(c.gen.length,0);assert.equal(c.deleted.length,0);
});

test('analyze: over 200 MB by actual bytes is rejected with 413 before upload',async()=>{
 const c=setup({storage:()=>bytesResponse(Buffer.alloc(MAX_BYTES+1,1),{'Content-Type':'video/mp4'})});
 const r=await analyze();
 assert.equal(r.code,413);
 assert.equal(c.uploads,0);
});

test('analyze: missing storage object is 404, non-video is 415, storage failure is 503',async()=>{
 setup({storage:()=>jsonResponse({message:'not found'},{status:400})});
 let r=await analyze();assert.equal(r.code,404);assert.equal(r.body.error,'Video not found.');
 m.restore();
 setup({storage:()=>bytesResponse(Buffer.from('hello'),{'Content-Type':'application/pdf'})});
 r=await analyze();assert.equal(r.code,415);assert.match(r.body.error,/Upload a video file/);
 m.restore();
 setup({storage:()=>Promise.reject(Object.assign(new Error('aborted'),{name:'TimeoutError'}))});
 r=await analyze();assert.equal(r.code,503);assert.match(r.body.error,/Could not load the video/);
 m.restore();
 setup({storage:()=>bytesResponse(Buffer.alloc(0),{'Content-Type':'video/mp4'})});
 r=await analyze();assert.equal(r.code,400);assert.equal(r.body.error,'The uploaded video is empty.');
});

test('analyze: Gemini upload failure returns 503 without calling a model; upload is still cleaned up if tracked',async()=>{
 const c=setup();
 const realFetch=globalThis.fetch;
 globalThis.fetch=async(url,opts={})=>{
  if(String(url)===G+'/upload/v1beta/files'){c.uploads++;return jsonResponse({},{headers:{'x-goog-upload-url':'https://upload.example/up'}})}
  if(String(url)==='https://upload.example/up')return jsonResponse({error:'too big'},{status:500});
  return realFetch(url,opts);
 };
 const r=await analyze();
 assert.equal(r.code,503);assert.match(r.body.error,/could not read this video/i);
 assert.equal(c.gen.length,0);
});

test('analyze: all models failing returns 503 and still deletes the uploaded file',async()=>{
 const c=setup({modelText:()=>jsonResponse({error:'down'},{status:503})});
 const r=await analyze();
 assert.equal(r.code,503);assert.equal(r.body.error,'The AI could not analyze this video. Try again shortly.');
 assert.equal(c.gen.length,4);
 assert.deepEqual(c.deleted,[`${G}/v1beta/files/f1`]);
});

test('analyze: model returning no usable segments retries without schema then returns 503 no_segments',async()=>{
 const c=setup({modelText:()=>JSON.stringify({summary:'x',segments:[{start:10,end:12,topic:'Tiny'}]})});
 const r=await analyze();
 assert.equal(r.code,503);assert.match(r.body.error,/No usable clip moments/);
 assert.equal(c.gen.length,2);
 assert.deepEqual(c.deleted,[`${G}/v1beta/files/f1`]);
});

test('refine: text-only prompt with current segments, no storage or upload, returns revised list',async()=>{
 const revised=JSON.stringify({summary:'Tighter list.',segments:[seg({start:15,end:45,title:'New punchy title',hook:'New hook'})]});
 const c=setup({modelText:revised});
 const r=await refine();
 assert.equal(r.code,200);
 assert.equal(r.body.ok,true);
 assert.equal(r.body.summary,'Tighter list.');
 assert.equal(r.body.segments[0].title,'New punchy title');
 assert.equal(r.body.segments[0].start,15);
 assert.equal(r.body.duration,120);
 // no storage call, no upload, no delete
 assert.equal(c.urls.some(u=>u.includes('/storage/')),false);
 assert.equal(c.uploads,0);assert.equal(c.deleted.length,0);
 assert.equal(c.parts.length,1);assert.equal(c.parts[0].text.length>0,true);
 assert.match(c.parts[0].text,/Make hooks punchier/);
 assert.match(c.parts[0].text,/Pricing tips/);
 assert.match(c.parts[0].text,/A talk about product demos/);
 assert.equal(c.gen.length,1);
});

test('refine: unusable output returns 503 with a rephrase message',async()=>{
 const c=setup({modelText:modelJson({segments:[]})});
 const r=await refine();
 assert.equal(r.code,503);assert.match(r.body.error,/could not update the list/);
 assert.equal(c.gen.length,2);
});
