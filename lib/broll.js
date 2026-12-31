// B-roll search across free-license media sources (server-side only).
// Openverse images, Wikimedia Commons images + videos, and optional Pexels/Pixabay when their API keys are set.
import {safeFetch,UA_APP,decodeEntities,stripHtml} from './web.js';

export const MAX_KEYWORDS=5,MAX_ITEMS=6,TTL=10*60*1000,CACHE_MAX=100;
const cache=new Map();
export function clearBrollCache(){cache.clear()}

const enc=encodeURIComponent;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const https=u=>{const s=String(u||'').trim();if(s.startsWith('//'))return 'https:'+s;return /^https:\/\//i.test(s)?s:''};
const clean=s=>decodeEntities(stripHtml(String(s||''))).replace(/\s+/g,' ').trim();
const stripExt=s=>s.replace(/\.[a-z0-9]{2,5}$/i,'');

// Small retrying JSON GET on top of the SSRF-guarded fetch. Returns null on failure or API error.
async function getJson(url,{headers={},timeout=8000,retries=0,log}={}){
 for(let i=0;i<=retries;i++){
  if(i)await sleep(300+250*i);
  try{
   const r=await safeFetch(url,{timeout,maxBytes:600000,headers:{Accept:'application/json',...headers}});
   if(!r.ok){if(i<retries)continue;break}
   let j;try{j=JSON.parse(r.text)}catch{if(i<retries)continue;break}
   if(j?.error){
    log?.warn('broll_api_error',{code:String(j.error.code||'error').slice(0,40)});
    if(j.error.code==='cirrussearch-too-busy-error'&&i<retries)continue;
    return null;
   }
   return j;
  }catch(e){if(i<retries)continue;log?.warn('broll_source_failed',{err:e?.name||'Error'})}
 }
 return null;
}

export async function searchOpenverse(keyword,{limit=MAX_ITEMS,log}={}){
 const size=Math.min(20,Math.max(limit,MAX_ITEMS));
 const j=await getJson(`https://api.openverse.org/v1/images/?q=${enc(keyword)}&page_size=${size}&license_type=commercial,modification&mature=false`,{headers:{'User-Agent':UA_APP},timeout:8000,log});
 const out=[];
 for(const r of Array.isArray(j?.results)?j.results:[]){
  const thumb=https(r?.thumbnail),url=https(r?.url)||thumb,page=https(r?.foreign_landing_url)||'';
  if(!r?.id||!thumb||!url)continue;
  const lic=r.license?`CC ${String(r.license).toUpperCase()}${r.license_version?' '+r.license_version:''}`:'See source';
  out.push({id:'ov-'+r.id,type:'image',title:clean(r.title)||'Untitled image',thumbnail:thumb,url,page,creator:clean(r.creator).slice(0,80)||'Unknown',license:clean(lic),source:'Openverse'+(r.source?` (${clean(r.source)})`:''),duration:0});
  if(out.length>=limit)break;
 }
 return out;
}

export async function searchCommonsImages(keyword,{limit=MAX_ITEMS,log}={}){
 const url='https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch='+enc(keyword+' filetype:bitmap')+'&gsrnamespace=6&gsrlimit='+Math.min(20,limit+2)+'&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=480&format=json';
 const j=await getJson(url,{headers:{'User-Agent':UA_APP},timeout:10000,retries:2,log});
 const pages=Object.values(j?.query?.pages||{}).sort((a,b)=>(a.index||0)-(b.index||0));
 const out=[];
 for(const p of pages){
  const ii=p?.imageinfo?.[0],em=ii?.extmetadata||{};
  const thumb=https(ii?.thumburl)||https(ii?.url),u=https(ii?.url)||thumb;
  if(!thumb||!u)continue;
  out.push({id:'wc-'+p.pageid,type:'image',title:clean(stripExt(String(p.title||'').replace(/^File:/i,''))).slice(0,100)||'Wikimedia image',thumbnail:thumb,url:u,page:https(ii.descriptionurl)||'',creator:clean(em.Artist?.value).slice(0,80)||'Unknown',license:clean(em.LicenseShortName?.value)||'See source',source:'Wikimedia Commons',duration:0});
  if(out.length>=limit)break;
 }
 return out;
}

// Wikimedia transcodes videos into several sizes; prefer a compact webm (480-720p) that plays in browsers.
export function pickWebm(derivatives){
 const list=(Array.isArray(derivatives)?derivatives:[]).filter(d=>/webm/i.test(d?.type||'')&&https(d.src));
 const hi=list.filter(d=>d.width>=480&&d.width<=720).sort((a,b)=>a.width-b.width);
 return https((hi[0]||list[0]||{}).src);
}

export async function searchCommonsVideos(keyword,{limit=MAX_ITEMS,log}={}){
 const url='https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch='+enc(keyword+' filetype:video')+'&gsrnamespace=6&gsrlimit='+Math.min(20,limit+2)+'&prop=videoinfo&viprop=url|mime|size|extmetadata|derivatives&viurlwidth=480&format=json';
 const j=await getJson(url,{headers:{'User-Agent':UA_APP},timeout:10000,retries:2,log});
 const pages=Object.values(j?.query?.pages||{}).sort((a,b)=>(a.index||0)-(b.index||0));
 const out=[];
 for(const p of pages){
  const vi=p?.videoinfo?.[0],em=vi?.extmetadata||{};
  const u=pickWebm(vi?.derivatives)||https(vi?.url);
  if(!u)continue;
  out.push({id:'wv-'+p.pageid,type:'video',title:clean(stripExt(String(p.title||'').replace(/^File:/i,''))).slice(0,100)||'Wikimedia video',thumbnail:https(vi.thumburl),url:u,page:https(vi.descriptionurl)||'',creator:clean(em.Artist?.value).slice(0,80)||'Unknown',license:clean(em.LicenseShortName?.value)||'See source',source:'Wikimedia Commons',duration:Number.isFinite(+vi.duration)?Math.round(+vi.duration):0});
  if(out.length>=limit)break;
 }
 return out;
}

// Title from a Pexels page URL slug: ".../video/people-walking-12345/" -> "People walking"
const slugTitle=page=>{const s=String(page||'').split('/').filter(Boolean).pop()||'';const t=clean(s.replace(/-\d+$/,'').replace(/[-_]+/g,' '));return t?t[0].toUpperCase()+t.slice(1):''};

export async function searchPexelsVideos(keyword,{key,limit=MAX_ITEMS,log}={}){
 if(!key)return [];
 const size=Math.min(20,Math.max(limit,3));
 const j=await getJson(`https://api.pexels.com/videos/search?query=${enc(keyword)}&per_page=${size}&orientation=landscape`,{headers:{Authorization:key},timeout:8000,log});
 const out=[];
 for(const v of Array.isArray(j?.videos)?j.videos:[]){
  const mp4=(Array.isArray(v.video_files)?v.video_files:[]).filter(f=>/mp4/i.test(f.file_type||'')&&https(f.link));
  const pick=mp4.filter(f=>f.width>=480&&f.width<=1280).sort((a,b)=>a.width-b.width)[0]||mp4[0];
  const u=https(pick?.link);
  if(!v.id||!u)continue;
  out.push({id:'pv-'+v.id,type:'video',title:slugTitle(v.url)||'Pexels video',thumbnail:https(v.image),url:u,page:https(v.url)||'',creator:clean(v.user?.name).slice(0,80)||'Unknown',license:'Pexels License',source:'Pexels',duration:Number.isFinite(+v.duration)?Math.round(+v.duration):0});
  if(out.length>=limit)break;
 }
 return out;
}

export async function searchPexelsImages(keyword,{key,limit=MAX_ITEMS,log}={}){
 if(!key)return [];
 const size=Math.min(20,Math.max(limit,3));
 const j=await getJson(`https://api.pexels.com/v1/search?query=${enc(keyword)}&per_page=${size}&orientation=landscape`,{headers:{Authorization:key},timeout:8000,log});
 const out=[];
 for(const p of Array.isArray(j?.photos)?j.photos:[]){
  const thumb=https(p.src?.large)||https(p.src?.medium)||https(p.src?.original);
  if(!p.id||!thumb)continue;
  out.push({id:'pi-'+p.id,type:'image',title:clean(p.alt).slice(0,100)||'Pexels photo',thumbnail:thumb,url:https(p.src?.original)||thumb,page:https(p.url)||'',creator:clean(p.photographer).slice(0,80)||'Unknown',license:'Pexels License',source:'Pexels',duration:0});
  if(out.length>=limit)break;
 }
 return out;
}

export async function searchPixabayVideos(keyword,{key,limit=MAX_ITEMS,log}={}){
 if(!key)return [];
 const size=Math.min(20,Math.max(limit,3));
 const j=await getJson(`https://pixabay.com/api/videos/?key=${enc(key)}&q=${enc(keyword)}&per_page=${size}&safesearch=true`,{timeout:8000,log});
 const out=[];
 for(const h of Array.isArray(j?.hits)?j.hits:[]){
  const vids=h.videos||{};
  const u=https(vids.medium?.url)||https(vids.small?.url)||https(vids.large?.url);
  if(!h.id||!u)continue;
  const thumb=https(vids.medium?.thumbnail)||https(vids.small?.thumbnail)||https(vids.large?.thumbnail)||(h.picture_id?`https://i.vimeocdn.com/video/${enc(String(h.picture_id))}_640x360.jpg`:'');
  out.push({id:'xbv-'+h.id,type:'video',title:clean(String(h.tags||'').split(',')[0]).slice(0,100)||'Pixabay video',thumbnail:thumb,url:u,page:https(h.pageURL)||'',creator:clean(h.user).slice(0,80)||'Unknown',license:'Pixabay License',source:'Pixabay',duration:Number.isFinite(+h.duration)?Math.round(+h.duration):0});
  if(out.length>=limit)break;
 }
 return out;
}

export async function searchPixabayImages(keyword,{key,limit=MAX_ITEMS,log}={}){
 if(!key)return [];
 const size=Math.min(20,Math.max(limit,3));
 const j=await getJson(`https://pixabay.com/api/?key=${enc(key)}&q=${enc(keyword)}&image_type=photo&per_page=${size}&safesearch=true`,{timeout:8000,log});
 const out=[];
 for(const h of Array.isArray(j?.hits)?j.hits:[]){
  const thumb=https(h.webformatURL)||https(h.largeImageURL);
  if(!h.id||!thumb)continue;
  out.push({id:'xbi-'+h.id,type:'image',title:clean(String(h.tags||'').split(',')[0]).slice(0,100)||'Pixabay photo',thumbnail:thumb,url:https(h.largeImageURL)||thumb,page:https(h.pageURL)||'',creator:clean(h.user).slice(0,80)||'Unknown',license:'Pixabay License',source:'Pixabay',duration:0});
  if(out.length>=limit)break;
 }
 return out;
}

export function normalizeKeywords(input){
 const list=Array.isArray(input)?input:typeof input==='string'?input.split(/[,\n]+/):[];
 const out=[],seen=new Set();
 for(const raw of list){
  const k=clean(String(raw||'')).slice(0,60);if(!k)continue;
  const kk=k.toLowerCase();if(seen.has(kk))continue;seen.add(kk);out.push(k);
  if(out.length>=MAX_KEYWORDS)break;
 }
 return out;
}
export const normalizeType=t=>t==='video'||t==='image'?t:'both';

const uniq=arr=>{const seen=new Set();return arr.filter(x=>{const k=x.id||x.url;if(!k||seen.has(k))return false;seen.add(k);return true})};

// Search all enabled sources for one keyword in parallel, then merge deterministically.
async function searchKeyword(keyword,type,limit,log){
 const pexels=process.env.PEXELS_API_KEY||'',pixabay=process.env.PIXABAY_API_KEY||'';
 const tasks=[];
 if(type!=='image'){
  tasks.push({kind:'video',label:'commons_videos',run:()=>searchCommonsVideos(keyword,{limit,log})});
  if(pexels)tasks.push({kind:'video',label:'pexels_videos',run:()=>searchPexelsVideos(keyword,{key:pexels,limit,log})});
  if(pixabay)tasks.push({kind:'video',label:'pixabay_videos',run:()=>searchPixabayVideos(keyword,{key:pixabay,limit,log})});
 }
 if(type!=='video'){
  tasks.push({kind:'image',label:'openverse',run:()=>searchOpenverse(keyword,{limit,log})});
  tasks.push({kind:'image',label:'commons_images',run:()=>searchCommonsImages(keyword,{limit,log})});
  if(pexels)tasks.push({kind:'image',label:'pexels_images',run:()=>searchPexelsImages(keyword,{key:pexels,limit,log})});
  if(pixabay)tasks.push({kind:'image',label:'pixabay_images',run:()=>searchPixabayImages(keyword,{key:pixabay,limit,log})});
 }
 const settled=await Promise.allSettled(tasks.map(t=>t.run()));
 let vids=[],imgs=[],failed=0;
 settled.forEach((r,i)=>{
  if(r.status==='rejected'){failed++;log?.warn('broll_source_failed',{source:tasks[i].label,err:r.reason?.name||'Error'});return}
  if(tasks[i].kind==='video')vids=vids.concat(r.value||[]);else imgs=imgs.concat(r.value||[]);
 });
 vids=uniq(vids);imgs=uniq(imgs);
 let items=[];
 if(type==='video')items=vids.slice(0,limit);
 else if(type==='image')items=imgs.slice(0,limit);
 else{
  // "Both": interleave videos and images so each keyword shows a mix, filling from whichever has more.
  let i=0,j=0;
  while(items.length<limit&&(i<vids.length||j<imgs.length)){
   if(i<vids.length)items.push(vids[i++]);
   if(items.length<limit&&j<imgs.length)items.push(imgs[j++]);
  }
 }
 return {items,failed};
}

// Search up to 5 keywords independently; each keyword gets up to `limit` (max 6) mixed items.
export async function searchBroll({keywords,type='both',limit=MAX_ITEMS,log}={}){
 const kws=normalizeKeywords(keywords).slice(0,MAX_KEYWORDS),t=normalizeType(type),lim=Math.min(MAX_ITEMS,Math.max(1,limit));
 if(!kws.length)return {keywords:[],type:t,groups:[],errors:0};
 const key=t+'|'+kws.map(k=>k.toLowerCase()).join('|');
 const hit=cache.get(key);
 if(hit&&hit.exp>Date.now())return hit.data;
 const results=await Promise.all(kws.map(keyword=>searchKeyword(keyword,t,lim,log)));
 const groups=kws.map((keyword,i)=>({keyword,items:results[i].items}));
 const data={keywords:kws,type:t,groups,errors:results.reduce((n,r)=>n+r.failed,0)};
 cache.set(key,{exp:Date.now()+TTL,data});
 while(cache.size>CACHE_MAX)cache.delete(cache.keys().next().value);
 return data;
}
