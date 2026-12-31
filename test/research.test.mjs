import {test,afterEach,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import handler,{MODELS,resetGroundingBackoff} from '../api/research.js';
import {webConfig,GROUNDED_MODELS} from '../lib/web.js';
import {setEnv,jsonResponse,mockFetch,invoke} from './helpers.mjs';

setEnv();
let m;
const realLookup=webConfig.lookup;
beforeEach(()=>{webConfig.lookup=async()=>[{address:'93.184.216.34',family:4}];resetGroundingBackoff()});
afterEach(()=>{m?.restore();m=null;webConfig.lookup=realLookup});

const GEN='https://generativelanguage.googleapis.com/v1beta/models/';
const grounded=(text='answer',sources=[{web:{uri:'https://a.example',title:'A'}}])=>jsonResponse({candidates:[{content:{parts:[{text}]},groundingMetadata:{...(Array.isArray(sources)?{groundingChunks:sources}:{}),searchEntryPoint:{renderedContent:'<div>s</div>'}}}]});
const ddgHtml=items=>'<html><body>'+items.map((r,i)=>`<div class="result results_links"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(r.url)}&amp;rut=x">${r.title}</a></h2><a class="result__snippet" href="#">${r.snippet||''}</a></div>`).join('')+'</body></html>';
const rss=items=>'<rss><channel>'+items.map(r=>`<item><title>${r.title}</title><link>${r.url}</link><description>${r.snippet||''}</description></item>`).join('')+'</channel></rss>';
const pageHtml=label=>`<html><head><title>x</title><style>.x{color:red}</style><script>evil()</script></head><body><nav>menu</nav><article><h1>${label}</h1><p>${'Concrete detail about short video hooks and retention. '.repeat(6)}</p></article><footer>foot</footer></body></html>`;

const DDG_OK=[{url:'https://a.example/trends',title:'Trend A',snippet:'Snippet A'},{url:'https://b.example/post',title:'Trend B',snippet:'Snippet B'},{url:'https://c.example/x',title:'Trend C',snippet:'Snippet C'}];
const BING_OK=[{url:'https://a.example/trends/',title:'Trend A dup',snippet:'dup'},{url:'https://d.example/new',title:'Trend D',snippet:'Snippet D'}];

// Configurable fetch mock. grounding(attempt, model) controls Gemini grounding; answer(model) controls plain Gemini.
function setup({authOk=true,rows=[{id:'x'}],authStatus=200,grounding,answer,ddg=null,bing=null,pages=true,onCall}={}){
 m=mockFetch(async(url,opts={})=>{
  onCall?.(url,opts);
  if(url.includes('/rest/v1/profiles?select=id&limit=1')){
   if(!authOk)throw new TypeError('fetch failed');
   if(!authStatus.toString().startsWith('2'))return jsonResponse({message:'bad'},{status:authStatus});
   const h=opts.headers||{};
   if(!h.apikey||!h.Authorization)return jsonResponse({message:'missing headers'},{status:401});
   return jsonResponse(rows);
  }
  if(url.startsWith(GEN)){
   const model=url.slice(GEN.length).split(':')[0],body=JSON.parse(opts.body);
   if(body.tools?.[0]?.google_search)return grounding?grounding(model,body):jsonResponse({error:'no grounding configured'},{status:500});
   return answer?answer(model,body):jsonResponse({error:'no answer configured'},{status:500});
  }
  if(url.startsWith('https://html.duckduckgo.com/html/?')){
   if(ddg===null)return jsonResponse('blocked',{status:503});
   return ddg==='throw'?Promise.reject(new TypeError('fetch failed')):jsonResponse(typeof ddg==='string'?ddg:ddgHtml(ddg),{headers:{'Content-Type':'text/html'}});
  }
  if(url.startsWith('https://www.bing.com/search?')){
   if(bing===null)return jsonResponse('blocked',{status:503});
   return bing==='throw'?Promise.reject(new TypeError('fetch failed')):jsonResponse(typeof bing==='string'?bing:rss(bing),{headers:{'Content-Type':'application/xml'}});
  }
  if(/^https:\/\/[abcd]\.example\//.test(url)||/^https:\/\/[^/]+\.example\//.test(url)){
   if(!pages)return jsonResponse('nope',{status:500});
   return jsonResponse(pageHtml('Page '+url),{headers:{'Content-Type':'text/html'}});
  }
  throw new Error('Unexpected fetch '+url);
 });
 return m;
}
const call=(body={question:'What hooks work?'})=>invoke(handler,{body});

test('GET is rejected with 405',async()=>{
 m=mockFetch(()=>{throw new Error('no fetch')});
 assert.equal((await invoke(handler,{method:'GET'})).code,405);
});

test('MODELS still aliases the grounded model list',()=>{
 assert.deepEqual(MODELS,GROUNDED_MODELS);
});

test('auth failure, bad token and non-member are rejected before calling Gemini',async()=>{
 setup({authOk:false});
 let r=await call();
 assert.equal(r.code,503);assert.match(r.body.error,/verify your session/);
 m.restore();setup({authStatus:401});
 r=await call();assert.equal(r.code,401);assert.equal(r.body.error,'Sign in again.');
 m.restore();setup({rows:[]});
 r=await call();assert.equal(r.code,403);assert.equal(r.body.error,'Team members only.');
});

test('empty or whitespace question is rejected with 400',async()=>{
 setup({onCall:(url)=>{if(!url.includes('/rest/v1/profiles'))throw new Error('no call expected '+url)}});
 for(const question of ['','   ']){const r=await call({question});assert.equal(r.code,400)}
 assert.equal(m.calls.length,2);
});

test('missing GEMINI_API_KEY returns 400',async()=>{
 const saved=process.env.GEMINI_API_KEY;delete process.env.GEMINI_API_KEY;
 try{
  setup({onCall:(url)=>{if(!url.includes('/rest/v1/profiles'))throw new Error('no call expected '+url)}});
  const r=await call();assert.equal(r.code,400);
  assert.equal(m.calls.length,1);
 }finally{process.env.GEMINI_API_KEY=saved}
});

test('grounded answer: returns text, up to 6 web sources and suggestions without touching search engines',async()=>{
 let sent=null;
 setup({
  grounding:(model,body)=>{sent={model,body};const many=[...Array(8)].map((_,i)=>({web:{uri:'https://s'+i+'.example',title:'S'+i}}));return grounded('Hooks are short.',[...many.slice(0,3),{unrelated:true},...many.slice(3)])},
  onCall:()=>{}
 });
 const r=await call({question:'What hooks work?'});
 assert.equal(r.code,200);
 assert.equal(r.body.text,'Hooks are short.');
 assert.equal(r.body.mode,'grounded');
 assert.equal(r.body.sources.length,6);
 assert.deepEqual(r.body.sources[0],{uri:'https://s0.example',title:'S0'});
 assert.equal(r.body.suggestions,'<div>s</div>');
 assert.equal(sent.model,GROUNDED_MODELS[0]);
 assert.deepEqual(sent.body.tools,[{google_search:{}}]);
 assert.match(sent.body.contents[0].parts[0].text,/Search the web and answer briefly/);
 assert.match(sent.body.contents[0].parts[0].text,/What hooks work\?$/);
 assert.equal(m.calls.filter(c=>/duckduckgo|bing/.test(c.url)).length,0);
});

test('non-quota grounding error falls through to web search and the next grounded model is tried',async()=>{
 const gModels=[];
 setup({
  grounding:(model)=>{gModels.push(model);if(model===GROUNDED_MODELS[0])return jsonResponse({error:'down'},{status:500});return grounded('Grounded by second model.','not-array')},
 });
 const r=await call();
 assert.equal(r.code,200);
 assert.deepEqual(gModels,[...GROUNDED_MODELS]);
 assert.equal(r.body.mode,'grounded');
 assert.equal(r.body.text,'Grounded by second model.');
 assert.deepEqual(r.body.sources,[]);
 assert.equal(r.body.suggestions,'<div>s</div>');
});

test('grounding quota failure falls back to DuckDuckGo + Bing + scraping + Gemini summary, then backs off',async()=>{
 let answerPrompt='';
 setup({
  grounding:()=>jsonResponse({error:'quota'},{status:429}),
  answer:(model,body)=>{answerPrompt=body.contents[0].parts[0].text;return jsonResponse({candidates:[{content:{parts:[{text:'This week hooks lead with a bold claim [1].'}]}}]})},
  ddg:DDG_OK,bing:BING_OK
 });
 const r=await call({question:'Trending hooks?'});
 assert.equal(r.code,200);
 assert.equal(r.body.mode,'web');
 assert.equal(r.body.text,'This week hooks lead with a bold claim [1].');
 assert.equal(r.body.suggestions,'');
 assert.deepEqual(r.body.sources.map(s=>s.uri),['https://a.example/trends','https://b.example/post','https://c.example/x','https://d.example/new']);
 assert.deepEqual(r.body.sources[0],{uri:'https://a.example/trends',title:'Trend A'});
 assert.match(answerPrompt,/Trending hooks\?/);
 assert.match(answerPrompt,/\[1\] Trend A/);
 assert.match(answerPrompt,/Excerpt: Page https:\/\/a\.example\/trends\nConcrete detail about short video hooks/);
 assert.doesNotMatch(answerPrompt,/evil\(\)|color:red/);
 // top 3 results are scraped; the 4th merged result is only used as a snippet source
 assert.equal(m.calls.filter(c=>/^https:\/\/[abcd]\.example\//.test(c.url)).length,3);
 // second call skips grounding entirely during the backoff window
 const before=m.calls.filter(c=>c.url.startsWith(GEN)&&JSON.parse(c.opts.body).tools).length;
 const r2=await call({question:'Another question?'});
 assert.equal(r2.code,200);
 const after=m.calls.filter(c=>c.url.startsWith(GEN)&&JSON.parse(c.opts.body).tools).length;
 assert.equal(before,1);assert.equal(after,1);
});

test('if Gemini summary fails too, raw search digest is returned as a snippets answer',async()=>{
 setup({
  grounding:()=>jsonResponse({error:'quota'},{status:429}),
  answer:()=>jsonResponse({error:'down'},{status:503}),
  ddg:DDG_OK,bing:BING_OK
 });
 const r=await call({question:'Trending hooks?'});
 assert.equal(r.code,200);
 assert.equal(r.body.mode,'snippets');
 assert.match(r.body.text,/^Top web results for “Trending hooks\?”/);
 assert.match(r.body.text,/1\. Trend A — Snippet A/);
 assert.equal(r.body.sources.length,4);
 assert.equal(r.body.suggestions,'');
});

test('one search engine failing still returns results from the other',async()=>{
 setup({
  grounding:()=>jsonResponse({error:'quota'},{status:429}),
  answer:()=>jsonResponse({candidates:[{content:{parts:[{text:'Answer from Bing only.'}]}}]}),
  ddg:'throw',bing:BING_OK
 });
 const r=await call();
 assert.equal(r.code,200);
 assert.equal(r.body.mode,'web');
 assert.deepEqual(r.body.sources.map(s=>s.uri),['https://a.example/trends/','https://d.example/new']);
});

test('all engines failing and grounding error returns 503',async()=>{
 setup({
  grounding:()=>jsonResponse({error:'down'},{status:500}),
  ddg:'throw',bing:null
 });
 const r=await call();
 assert.equal(r.code,503);
 assert.match(r.body.error,/Web search is unavailable/);
});

test('search results pointing at private or non-https hosts are never fetched',async()=>{
 const fetched=[];
 setup({
  grounding:()=>jsonResponse({error:'quota'},{status:429}),
  answer:()=>jsonResponse({candidates:[{content:{parts:[{text:'Answer.'}]}}]}),
  ddg:[{url:'http://127.0.0.1/admin',title:'Bad',snippet:'bad'},{url:'https://localhost/secret',title:'Bad2',snippet:'bad2'}],
  bing:[{url:'https://intranet.local/data',title:'Bad3',snippet:'bad3'},{url:'https://e.example/ok',title:'Good',snippet:'ok'}],
  onCall:(url)=>{fetched.push(url)}
 });
 const r=await call();
 assert.equal(r.code,200);
 assert.equal(r.body.mode,'web');
 assert.ok(fetched.some(u=>u==='https://e.example/ok'));
 assert.ok(!fetched.some(u=>/127\.0\.0\.1|localhost|intranet\.local/.test(u)));
});
