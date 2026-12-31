import {test,afterEach,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/broll.js';
import {webConfig,UA_APP} from '../lib/web.js';
import {searchBroll,searchOpenverse,searchCommonsImages,searchCommonsVideos,searchPexelsVideos,searchPixabayVideos,pickWebm,normalizeKeywords,normalizeType,clearBrollCache} from '../lib/broll.js';
import {setEnv,mkToken,jsonResponse,mockFetch,invoke} from './helpers.mjs';

const publicLookup=async()=>[{address:'93.184.216.34',family:4}];
const realLookup=webConfig.lookup,realNow=Date.now;
let m;
beforeEach(()=>{setEnv({PEXELS_API_KEY:undefined,PIXABAY_API_KEY:undefined});webConfig.lookup=publicLookup;clearBrollCache()});
afterEach(()=>{m?.restore();m=null;webConfig.lookup=realLookup;Date.now=realNow});

function setup({busyFirst=false,failSources=false,authOk=true,rows=[{id:'x'}],authStatus=200}={}){
 const calls=[];let commonsVideoCalls=0;
 m=mockFetch(async(url,opts={})=>{
  calls.push({url,opts});
  if(url.includes('/rest/v1/profiles?select=id&limit=1')){
   if(!authOk)throw new TypeError('fetch failed');
   if(!authStatus.toString().startsWith('2'))return jsonResponse({message:'bad'},{status:authStatus});
   const h=opts.headers||{};
   if(!h.apikey||!h.Authorization)return jsonResponse({message:'missing headers'},{status:401});
   return jsonResponse(rows);
  }
  if(url.includes('api.openverse.org')){
   if(failSources)throw new TypeError('fetch failed');
   return jsonResponse({results:[
    {id:'o1',title:'Office desk',thumbnail:'https://thumb.openverse/o1.jpg',url:'https://img.openverse/o1.jpg',foreign_landing_url:'https://page.openverse/o1',creator:'Ann',license:'by',license_version:'4.0',source:'flickr'},
    {id:'o2',title:'Bad http',thumbnail:'http://insecure/t.jpg',url:'http://insecure/i.jpg',foreign_landing_url:'http://insecure/p'},
    {id:'o3',title:'No thumb',thumbnail:'',url:'https://img.openverse/o3.jpg'}
   ]});
  }
  if(url.includes('commons.wikimedia.org')&&url.includes('filetype%3Abitmap')){
   if(failSources)throw new TypeError('fetch failed');
   return jsonResponse({query:{pages:{
    '11':{pageid:11,index:2,title:'File:Desk 2.0.jpg',imageinfo:[{url:'https://upload.wikimedia.org/desk2.jpg',thumburl:'https://thumb.wikimedia/desk2-480.jpg',descriptionurl:'https://commons.wikimedia.org/wiki/File:Desk_2.0.jpg',extmetadata:{Artist:{value:'<a href="x">Bob &amp; Co</a>'},LicenseShortName:{value:'CC BY-SA 4.0'}}}]},
    '10':{pageid:10,index:1,title:'File:Office desk.webp',imageinfo:[{url:'https://upload.wikimedia.org/desk.webp',thumburl:'https://thumb.wikimedia/desk-480.webp',descriptionurl:'https://commons.wikimedia.org/wiki/File:Office_desk.webp',extmetadata:{Artist:{value:'<span>Zoe</span>'},LicenseShortName:{value:'CC0'}}}]}
   }}});
  }
  if(url.includes('commons.wikimedia.org')&&url.includes('filetype%3Avideo')){
   if(failSources)throw new TypeError('fetch failed');
   commonsVideoCalls++;
   if(busyFirst&&commonsVideoCalls===1)return jsonResponse({error:{code:'cirrussearch-too-busy-error',info:'busy'}});
   return jsonResponse({query:{pages:{
    '21':{pageid:21,index:1,title:'File:Typing on a laptop.webm',videoinfo:[{url:'https://upload.wikimedia.org/orig.webm',thumburl:'//thumb.wikimedia/typing.jpg',descriptionurl:'https://commons.wikimedia.org/wiki/File:Typing.webm',duration:12.6,extmetadata:{Artist:{value:'<a>Cy</a>'},LicenseShortName:{value:'CC BY 4.0'}},derivatives:[
     {src:'//upload.wikimedia.org/transcoded/typing.240p.vp9.webm',type:'video/webm; codecs="vp9, opus"',width:240},
     {src:'//upload.wikimedia.org/transcoded/typing.646p.vp9.webm',type:'video/webm; codecs="vp9, opus"',width:646},
     {src:'//upload.wikimedia.org/transcoded/typing.1452p.vp9.webm',type:'video/webm; codecs="vp9, opus"',width:1452}
    ]}]},
    '22':{pageid:22,index:2,title:'File:Broken.mp4',videoinfo:[{url:'http://insecure/orig.mp4',derivatives:[]}]}
   }}});
  }
  if(url.startsWith('https://api.pexels.com/videos/search')){
   if(!process.env.PEXELS_API_KEY)throw new Error('pexels called without a key');
   return jsonResponse({videos:[{id:900,url:'https://www.pexels.com/video/people-walking-900/',image:'https://images.pexels/v900.jpeg',duration:8.2,user:{name:'Dee'},video_files:[{file_type:'video/mp4',link:'https://videos.pexels/hd.mp4',width:1920},{file_type:'video/mp4',link:'https://videos.pexels/sd.mp4',width:640}]}]});
  }
  if(url.startsWith('https://api.pexels.com/v1/search')){
   if(!process.env.PEXELS_API_KEY)throw new Error('pexels called without a key');
   return jsonResponse({photos:[{id:901,url:'https://www.pexels.com/photo/office-901/',photographer:'Eve',alt:'Office plants',src:{original:'https://images.pexels/p901-orig.jpeg',large:'https://images.pexels/p901-large.jpeg',medium:'https://images.pexels/p901-med.jpeg'}}]});
  }
  if(url.startsWith('https://pixabay.com/api/videos/')){
   if(!process.env.PIXABAY_API_KEY)throw new Error('pixabay called without a key');
   return jsonResponse({hits:[
    {id:700,pageURL:'https://pixabay.com/videos/id-700/',tags:'coffee, cup, cafe',duration:15,user:'Fay',picture_id:'123',videos:{medium:{url:'https://cdn.pixabay/v700-640.mp4',thumbnail:'https://cdn.pixabay/v700-640.jpg'}}},
    {id:701,pageURL:'https://pixabay.com/videos/id-701/',tags:'coffee beans',duration:9,user:'Gus',picture_id:'456',videos:{small:{url:'https://cdn.pixabay/v701-426.mp4'}}}
   ]});
  }
  if(url.startsWith('https://pixabay.com/api/?')){
   if(!process.env.PIXABAY_API_KEY)throw new Error('pixabay called without a key');
   return jsonResponse({hits:[{id:710,pageURL:'https://pixabay.com/photos/id-710/',tags:'coffee cup, cafe',user:'Hal',webformatURL:'https://cdn.pixabay/i710-640.jpg',largeImageURL:'https://cdn.pixabay/i710-1280.jpg'}]});
  }
  throw new Error('Unexpected fetch '+url);
 });
 return {calls,commonsVideoCalls:()=>commonsVideoCalls};
}

test('pickWebm prefers the smallest webm between 480 and 720 wide and prefixes protocol-relative URLs',()=>{
 assert.equal(pickWebm([
  {src:'//u/a.240p.webm',type:'video/webm',width:240},
  {src:'//u/a.720p.webm',type:'video/webm',width:720},
  {src:'//u/a.480p.webm',type:'video/webm',width:480},
  {src:'//u/a.1080p.webm',type:'video/webm',width:1080},
  {src:'//u/a.480p.mov',type:'video/quicktime',width:480}
 ]),'https://u/a.480p.webm');
 assert.equal(pickWebm([{src:'//u/small.webm',type:'video/webm',width:240},{src:'//u/big.webm',type:'video/webm',width:1452}]),'https://u/small.webm');
 assert.equal(pickWebm([{src:'http://u/no.webm',type:'video/webm',width:480}]),'');
 assert.equal(pickWebm(null),'');
});

test('normalizeKeywords trims, dedupes, splits comma/newline input and caps at 5 keywords of 60 chars',()=>{
 assert.deepEqual(normalizeKeywords(['  Office Desk ','office desk','cafe, night city','x'.repeat(80),'four','five','six']),['Office Desk','cafe, night city','x'.repeat(60),'four','five']);
 assert.deepEqual(normalizeKeywords('a, b\nc, , A'),['a','b','c']);
 assert.deepEqual(normalizeKeywords(''),[]);
 assert.equal(normalizeType('video'),'video');assert.equal(normalizeType('image'),'image');assert.equal(normalizeType('both'),'both');assert.equal(normalizeType('gif'),'both');assert.equal(normalizeType(undefined),'both');
});

test('searchOpenverse normalizes fields, drops non-https media, sends UA and safety/size params',async()=>{
 const {calls}=setup();
 const out=await searchOpenverse('office desk');
 assert.equal(out.length,1);
 assert.deepEqual(out[0],{id:'ov-o1',type:'image',title:'Office desk',thumbnail:'https://thumb.openverse/o1.jpg',url:'https://img.openverse/o1.jpg',page:'https://page.openverse/o1',creator:'Ann',license:'CC BY 4.0',source:'Openverse (flickr)',duration:0});
 assert.equal(calls.length,1);
 assert.match(calls[0].url,/^https:\/\/api\.openverse\.org\/v1\/images\/\?q=office%20desk&page_size=6/);
 assert.match(calls[0].url,/license_type=commercial,modification/);assert.match(calls[0].url,/mature=false/);
 assert.equal(calls[0].opts.headers['User-Agent'],UA_APP);
});

test('searchCommonsImages orders by search index, strips File: prefix and HTML from creator, keeps https URLs',async()=>{
 const {calls}=setup();
 const out=await searchCommonsImages('office desk');
 assert.deepEqual(out.map(x=>x.id),['wc-10','wc-11']);
 assert.deepEqual(out[0],{id:'wc-10',type:'image',title:'Office desk',thumbnail:'https://thumb.wikimedia/desk-480.webp',url:'https://upload.wikimedia.org/desk.webp',page:'https://commons.wikimedia.org/wiki/File:Office_desk.webp',creator:'Zoe',license:'CC0',source:'Wikimedia Commons',duration:0});
 assert.equal(out[1].title,'Desk 2.0');assert.equal(out[1].creator,'Bob & Co');assert.equal(out[1].license,'CC BY-SA 4.0');
 assert.equal(calls[0].opts.headers['User-Agent'],UA_APP);
 assert.match(calls[0].url,/filetype%3Abitmap/);assert.match(calls[0].url,/iiurlwidth=480/);
});

test('searchCommonsVideos retries when Commons search is busy, picks the 646p webm, normalizes thumbnail/duration/creator',async()=>{
 const {calls,commonsVideoCalls}=setup({busyFirst:true});
 const out=await searchCommonsVideos('typing');
 assert.equal(commonsVideoCalls(),2);
 assert.equal(out.length,1);
 assert.deepEqual(out[0],{id:'wv-21',type:'video',title:'Typing on a laptop',thumbnail:'https://thumb.wikimedia/typing.jpg',url:'https://upload.wikimedia.org/transcoded/typing.646p.vp9.webm',page:'https://commons.wikimedia.org/wiki/File:Typing.webm',creator:'Cy',license:'CC BY 4.0',source:'Wikimedia Commons',duration:13});
 const videoCalls=calls.filter(c=>c.url.includes('filetype%3Avideo'));
 assert.equal(videoCalls.length,2);
 assert.ok(videoCalls.every(c=>c.opts.headers['User-Agent']===UA_APP));
 assert.match(videoCalls[0].url,/viprop=url\|mime\|size\|extmetadata\|derivatives/);
});

test('searchBroll: both = interleaved video + image mix up to 6, no optional providers called without keys',async()=>{
 const {calls}=setup();
 const out=await searchBroll({keywords:['office desk'],type:'both'});
 assert.equal(out.keywords.length,1);assert.equal(out.type,'both');
 const items=out.groups[0].items;
 assert.deepEqual(items.map(x=>x.id),['wv-21','ov-o1','wc-10','wc-11']);
 assert.ok(items.every(x=>/^https:\/\//.test(x.thumbnail)&&/^https:\/\//.test(x.url)&&(!x.page||/^https:\/\//.test(x.page))));
 assert.equal(calls.some(c=>/pexels|pixabay/.test(c.url)),false);
 assert.equal(out.errors,0);
});

test('searchBroll: type video returns only videos, type image returns only images and skips video sources',async()=>{
 const {calls}=setup();
 const v=await searchBroll({keywords:['office desk'],type:'video'});
 assert.deepEqual(v.groups[0].items.map(x=>[x.id,x.type]),[['wv-21','video']]);
 assert.equal(calls.some(c=>c.url.includes('api.openverse.org')||c.url.includes('filetype%3Abitmap')),false);
 clearBrollCache();
 const before=calls.length;
 const i=await searchBroll({keywords:['office desk'],type:'image'});
 assert.deepEqual(i.groups[0].items.map(x=>[x.id,x.type]),[['ov-o1','image'],['wc-10','image'],['wc-11','image']]);
 assert.equal(calls.slice(before).some(c=>c.url.includes('filetype%3Avideo')),false);
});

test('environment keys enable Pexels and Pixabay sources and results are normalized',async()=>{
 setup();
 assert.equal((await searchBroll({keywords:['office'],type:'video'})).groups[0].items.length,1);
 m.restore();
 clearBrollCache();
 setEnv({PEXELS_API_KEY:'pk-test',PIXABAY_API_KEY:'xb-test'});
 const {calls}=setup();
 const out=await searchBroll({keywords:['office'],type:'video'});
 assert.deepEqual(out.groups[0].items.map(x=>x.id),['wv-21','pv-900','xbv-700','xbv-701']);
 const px=out.groups[0].items.find(x=>x.id==='pv-900');
 assert.equal(px.url,'https://videos.pexels/sd.mp4');assert.equal(px.title,'People walking');assert.equal(px.creator,'Dee');assert.equal(px.license,'Pexels License');assert.equal(px.source,'Pexels');assert.equal(px.duration,8);
 const xb=out.groups[0].items.find(x=>x.id==='xbv-700');
 assert.equal(xb.url,'https://cdn.pixabay/v700-640.mp4');assert.equal(xb.thumbnail,'https://cdn.pixabay/v700-640.jpg');assert.equal(xb.title,'coffee');assert.equal(xb.duration,15);assert.equal(xb.license,'Pixabay License');
 const pexelsCall=calls.find(c=>c.url.startsWith('https://api.pexels.com/videos/search'));
 assert.equal(pexelsCall.opts.headers.Authorization,'pk-test');
 assert.match(calls.find(c=>c.url.startsWith('https://pixabay.com/api/videos/')).url,/key=xb-test/);
 // images: openverse + commons + pexels + pixabay, interleaved with videos capped at 6
 clearBrollCache();
 const both=await searchBroll({keywords:['office'],type:'both'});
 assert.deepEqual(both.groups[0].items.map(x=>x.id),['wv-21','ov-o1','pv-900','wc-10','xbv-700','wc-11']);
 clearBrollCache();
 const imgs=await searchBroll({keywords:['office'],type:'image'});
 assert.deepEqual(imgs.groups[0].items.map(x=>x.id),['ov-o1','wc-10','wc-11','pi-901','xbi-710']);
 const pi=imgs.groups[0].items.find(x=>x.id==='pi-901');
 assert.equal(pi.thumbnail,'https://images.pexels/p901-large.jpeg');assert.equal(pi.url,'https://images.pexels/p901-orig.jpeg');assert.equal(pi.creator,'Eve');
 const bi=imgs.groups[0].items.find(x=>x.id==='xbi-710');
 assert.equal(bi.thumbnail,'https://cdn.pixabay/i710-640.jpg');assert.equal(bi.url,'https://cdn.pixabay/i710-1280.jpg');assert.equal(bi.title,'coffee cup');
});

test('searchPixabayVideos falls back to a vimeocdn thumbnail when none is provided',async()=>{
 setEnv({PIXABAY_API_KEY:'xb-test'});
 setup();
 const out=await searchPixabayVideos('coffee',{key:'xb-test'});
 assert.equal(out.length,2);
 assert.equal(out[1].thumbnail,'https://i.vimeocdn.com/video/456_640x360.jpg');
 assert.equal(out[1].url,'https://cdn.pixabay/v701-426.mp4');
});

test('searchBroll handles several keywords independently, caps at 5, and survives all sources failing',async()=>{
 setup();
 const out=await searchBroll({keywords:['office desk','typing','cafe','four','five','six'],type:'both'});
 assert.equal(out.keywords.length,5);
 assert.equal(out.groups.length,5);
 assert.equal(out.groups[0].items.length,4);
 assert.ok(out.groups.every(g=>g.items.length<=6));
 m.restore();
 const f=setup({failSources:true});
 const bad=await searchBroll({keywords:['office'],type:'both'});
 assert.deepEqual(bad.groups,[{keyword:'office',items:[]}]);
 // openverse (1 attempt) + commons images and videos (1 + 2 retries each); no optional providers configured
 assert.equal(f.calls.length,7);
 assert.ok(f.calls.every(c=>/api\.openverse\.org|commons\.wikimedia\.org/.test(c.url)));
});

test('searchBroll caches results for 10 minutes per type+keywords and clears on demand',async()=>{
 const {calls}=setup();
 await searchBroll({keywords:['office desk'],type:'both'});
 const n=calls.length;
 await searchBroll({keywords:['Office Desk'],type:'both'});
 assert.equal(calls.length,n,'cache hit should not fetch');
 await searchBroll({keywords:['office desk'],type:'video'});
 assert.ok(calls.length>n,'different type is a separate cache key');
 const n2=calls.length;
 Date.now=()=>realNow()+11*60*1000;
 await searchBroll({keywords:['office desk'],type:'both'});
 assert.ok(calls.length>n2,'expired entry is refetched');
 const n3=calls.length;
 clearBrollCache();
 await searchBroll({keywords:['office desk'],type:'both'});
 assert.ok(calls.length>n3);
});

const api=body=>invoke(handler,{body});
const callBody={keywords:['office desk'],type:'both'};

test('GET is rejected with 405',async()=>{
 setup();
 m.restore();
 m=mockFetch(()=>{throw new Error('no fetch')});
 assert.equal((await invoke(handler,{method:'GET'})).code,405);
});

test('handler auth: network failure 503, invalid token 401, non-member 403 before any media request',async()=>{
 setup({authOk:false});
 let r=await api(callBody);
 assert.equal(r.code,503);assert.match(r.body.error,/verify your session/);
 m.restore();setup({authStatus:401});
 r=await api(callBody);assert.equal(r.code,401);assert.equal(r.body.error,'Sign in again.');
 m.restore();setup({rows:[]});
 r=await api(callBody);assert.equal(r.code,403);assert.equal(r.body.error,'Team members only.');
 m.restore();
 const c=setup({rows:[{id:'x'}]});
 const tok=mkToken('99999999-9999-9999-9999-999999999999');
 r=await invoke(handler,{token:tok,body:callBody});
 assert.equal(r.code,200);
 const db=c.calls.find(x=>x.url.includes('/rest/v1/profiles'));
 assert.equal(db.opts.headers.Authorization,'Bearer '+tok);
});

test('handler validation: empty keywords 400, query fallback, type default, keywords capped at 5',async()=>{
 const {calls}=setup();
 for(const body of [{},{keywords:['  ','']},{keywords:'   '},{query:' , '}]){const r=await api(body);assert.equal(r.code,400);assert.equal(r.body.error,'Add at least one keyword.')}
 assert.equal(calls.filter(c=>!c.url.includes('/rest/v1/profiles')).length,0);
 const q=await api({query:'office desk, typing',type:'gif'});
 assert.equal(q.code,200);assert.deepEqual(q.body.keywords,['office desk','typing']);assert.equal(q.body.type,'both');
 const many=await api({keywords:['office '+'x'.repeat(80),'a','b','c','d','e','f'],type:'image'});
 assert.equal(many.code,200);assert.equal(many.body.keywords.length,5);assert.ok(many.body.keywords.every(k=>k.length<=60));assert.equal(many.body.type,'image');
 assert.equal(many.body.groups.length,5);
});

test('handler returns 200 with empty groups when every source is unreachable',async()=>{
 setup({failSources:true});
 const r=await api({keywords:['office']});
 assert.equal(r.code,200);
 assert.deepEqual(r.body.groups,[{keyword:'office',items:[]}]);
});
