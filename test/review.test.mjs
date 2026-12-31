import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/review.js';
import {clipId,camp,videoPath,setEnv,mkToken,jsonResponse,bytesResponse,mockFetch,invoke} from './helpers.mjs';

setEnv();
let m;
afterEach(()=>{m?.restore();m=null});

const modelOutput=JSON.stringify({
 verdict:'Needs changes',
 review:'• (0:02) Hook is slower than the reference.\n• (0:10) Captions missing.',
 checklist:[
  {item:'Opening is engaging',done:true,evidence:'Strong opening'},
  {item:'Audio is clear',done:true},
  {item:'Captions/subtitles created',done:true},
  {item:'Final video approved',done:true},
  {item:'Published URL added',done:true},
  {item:'Not a real item',done:true},
  {item:'Relevant B-roll added',done:false},
  {item:'Opening is engaging',done:true}
 ]
});

function setup({role='owner',modelText=modelOutput,mainLen=9,mainContentLength,commentOk=true,checksOk=true,clipFound=true,generationFail=false,poll=false}={}){
 const calls={comments:null,checks:null,checksPrefer:null,prompts:[],parts:null,deleted:[],uploads:0,genModels:[],cfgs:[]};
 m=mockFetch(async(url,opts={})=>{
  if(url.includes('/rest/v1/clips?'))return jsonResponse(clipFound?[{id:clipId,title:'Demo clip',platform:'TikTok',campaign_id:camp,campaigns:{platform:'YouTube Shorts',max_seconds:45,rules:'Strong hook'}}]:[]);
  if(url.includes('/rest/v1/profiles?'))return jsonResponse([{role}]);
  if(url.includes('/storage/v1/object/list/files')){
   const body=JSON.parse(opts.body);
   if(body.prefix.endsWith('/reference-videos'))return jsonResponse([
    {name:'1700000000000-best.mp4',metadata:{size:1000}},
    {name:'1600000000000-older.mp4',metadata:{size:1000}},
    {name:'.emptyFolderPlaceholder',metadata:{}}
   ]);
   return jsonResponse([{id:'x',name:'brief.pdf',metadata:{size:500}},{id:null,name:'reference-videos',metadata:null}]);
  }
  if(url.includes('/storage/v1/object/authenticated/files/')){
   if(url.includes('reference-videos'))return bytesResponse(Buffer.from('REFVIDEO'),{'Content-Type':'video/mp4','Content-Length':'8'});
   if(url.includes('brief.pdf'))return bytesResponse(Buffer.from('%PDF-1.4'),{'Content-Type':'application/pdf','Content-Length':'8'});
   const buf=Buffer.alloc(mainLen,1);
   const h={'Content-Type':'video/mp4','Content-Length':String(mainContentLength??mainLen)};
   return new Promise(resolve=>resolve(new Response(buf,{status:200,headers:h})));
  }
  if(url.startsWith('https://generativelanguage.googleapis.com/upload/v1beta/files')){calls.uploads++;return jsonResponse({},{headers:{'x-goog-upload-url':'https://upload.example/up'}})}
  if(url==='https://upload.example/up')return jsonResponse({file:{name:'files/f'+(calls.uploads),uri:'https://gemini/f'+calls.uploads,state:poll?'PROCESSING':'ACTIVE'}});
  if(url==='https://gemini/f1'||url==='https://gemini/f2'||url==='https://gemini/f3')return jsonResponse({file:{name:'files/fx',uri:url,state:'ACTIVE'}});
  if(url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')){
   const model=url.split('/models/')[1].split(':')[0];calls.genModels.push(model);
   if(generationFail)return jsonResponse({error:'down'},{status:500});
   const body=JSON.parse(opts.body);
   if(body.contents?.[0]?.parts){calls.parts=body.contents[0].parts;calls.prompts.push(body.contents[0].parts.at(-1).text)}
   calls.cfgs.push(body.generationConfig);
   const out=typeof modelText==='function'?modelText(calls):modelText;
   return jsonResponse({candidates:[{content:{parts:[{text:out}]}}]});
  }
  if(url.startsWith('https://generativelanguage.googleapis.com/v1beta/files/')){calls.deleted.push(url);return jsonResponse({})}
  if(url.includes('/rest/v1/checks')){calls.checks=JSON.parse(opts.body);calls.checksPrefer=opts.headers.Prefer;return checksOk?jsonResponse(calls.checks.map(r=>({...r}))):jsonResponse({message:'no'},{status:500})}
  if(url.includes('/rest/v1/comments')){calls.comments=JSON.parse(opts.body);return commentOk?jsonResponse([{id:'c1'}]):jsonResponse({message:'no'},{status:500})}
  throw new Error('Unexpected fetch '+url);
 });
 return calls;
}
const run=()=>invoke(handler,{body:{clip:clipId,path:videoPath}});

test('GET is rejected with 405',async()=>{
 m=mockFetch(()=>{throw new Error('no fetch expected')});
 const r=await invoke(handler,{method:'GET'});
 assert.equal(r.code,405);
});

test('bad clip id or path traversal is rejected before any network call',async()=>{
 m=mockFetch(()=>{throw new Error('no fetch expected')});
 for(const body of [{clip:'nope',path:videoPath},{clip:clipId,path:`${videoPath}/../../x`},{clip:clipId,path:`other/clips/not-the-clip/file.mp4`}]){
  const r=await invoke(handler,{body});
  assert.equal(r.code,400);
  assert.equal(r.body.error,'Bad request.');
 }
});

test('owner review uploads main + 2 refs + doc, ticks eligible items, saves comment, deletes uploads',async()=>{
 const c=setup({role:'owner'});
 const r=await run();
 assert.equal(r.code,200);
 assert.deepEqual(r.body,{ok:true,checked:['Opening is engaging','Audio is clear','Captions/subtitles created'],references:2});
 assert.equal(c.uploads,3);
 assert.deepEqual(c.parts.map(p=>p.file_data?'file':p.inline_data?'inline':'text'),['file','file','file','inline','text']);
 assert.match(c.prompts[0],/2 reference videos are attached/);
 assert.match(c.prompts[0],/reference video/i);
 assert.deepEqual(c.checks.map(x=>x.item),['Opening is engaging','Audio is clear','Captions/subtitles created']);
 assert.match(c.checksPrefer,/resolution=merge-duplicates/);
 assert.match(c.comments.text,/^AI review:\nVerdict: Needs changes/);
 assert.match(c.comments.text,/Checklist ticked automatically: Opening is engaging, Audio is clear, Captions\/subtitles created/);
 assert.equal(c.deleted.length,3);
 assert.ok(c.genModels.every(Boolean));
});

test('editor review never writes owner-only or human checklist rows',async()=>{
 const c=setup({role:'editor'});
 const r=await run();
 assert.equal(r.code,200);
 assert.deepEqual(r.body.checked,['Opening is engaging','Audio is clear']);
 assert.deepEqual(c.checks.map(x=>x.item),['Opening is engaging','Audio is clear']);
 assert.equal(c.deleted.length,3);
});

test('non-JSON model output falls back to a plain prompt and still saves a review',async()=>{
 const c=setup({role:'owner',modelText:(calls)=>calls.prompts.length===1?'Verdict: Ready\nLooks good.':modelOutput});
 const r=await run();
 assert.equal(r.code,200);
 assert.equal(c.prompts.length,2);
 assert.equal(c.cfgs[0].responseMimeType,'application/json');
 assert.equal(c.cfgs[1],undefined);
 assert.equal(c.prompts[1],c.prompts[0]);
 assert.match(c.comments.text,/Verdict: Needs changes/);
 assert.equal(c.deleted.length,3);
});

test('clip not visible returns 403',async()=>{
 setup({clipFound:false});
 const r=await run();
 assert.equal(r.code,403);
 assert.equal(r.body.error,'You cannot review this clip.');
});

test('main video over 150 MB is rejected with 413 before uploading',async()=>{
 const c=setup({mainContentLength:150*1024*1024+1});
 const r=await run();
 assert.equal(r.code,413);
 assert.match(r.body.error,/over 150 MB/);
 assert.equal(c.uploads,0);
 assert.equal(c.comments,null);
});

test('main video over 150 MB without content-length is rejected after buffering',async()=>{
 const c=setup({mainLen:150*1024*1024+1,mainContentLength:''});
 const r=await run();
 assert.equal(r.code,413);
 assert.equal(c.uploads,0);
});

test('failed comment save returns 500, reports checklist saved, and still deletes uploads',async()=>{
 const c=setup({role:'owner',commentOk:false});
 const r=await run();
 assert.equal(r.code,500);
 assert.match(r.body.error,/checklist was updated/);
 assert.equal(c.checks.length,3);
 assert.equal(c.deleted.length,3);
});

test('failed checklist write still saves comment without claiming ticks',async()=>{
 const c=setup({role:'owner',checksOk:false});
 const r=await run();
 assert.equal(r.code,200);
 assert.deepEqual(r.body.checked,[]);
 assert.doesNotMatch(c.comments.text,/Checklist ticked/);
 assert.equal(c.deleted.length,3);
});

test('model unavailable returns 503 and deletes already uploaded files',async()=>{
 const c=setup({generationFail:true});
 const r=await run();
 assert.equal(r.code,503);
 assert.equal(c.deleted.length,3);
 assert.equal(c.comments,null);
});

test('authorization header is required and passed through to Supabase',async()=>{
 const c=setup();
 const tok=mkToken('99999999-9999-9999-9999-999999999999');
 const r=await invoke(handler,{token:tok,body:{clip:clipId,path:videoPath}});
 assert.equal(r.code,200);
 const db=m.calls.find(x=>x.url.includes('/rest/v1/clips?'));
 assert.equal(db.opts.headers.Authorization,'Bearer '+tok);
 assert.equal(c.deleted.length,3);
});
