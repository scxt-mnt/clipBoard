// Vercel function: Studio video analysis. "analyze" watches an uploaded full-length video and returns
// topic segments with titles, hooks, captions and hashtags; "refine" applies a text instruction to an existing list.
import {tracker} from '../lib/log.js';
import {sanitizeSegments,SEGMENT_SCHEMA,analyzePrompt,refinePrompt} from '../lib/segment.js';
export const config={maxDuration:60};
export const MODELS=['gemini-3.5-flash-lite','gemini-3.6-flash'];
export const MAX_BYTES=200*1024*1024,MAX_SEG_JSON=40*1024,MAX_DURATION=6*3600;
const G='https://generativelanguage.googleapis.com';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

function parseJson(text){
 if(!text)return null;
 try{return JSON.parse(text)}catch{}
 const m=text.match(/\{[\s\S]*\}/);
 if(m)try{return JSON.parse(m[0])}catch{}
 return null;
}

// Only Studio uploads: <team uuid>/studio/<project id>/<timestamp>-<file name>
export function validPath(p){
 if(typeof p!=='string'||p.length<10||p.length>400||p.includes('..')||p.includes('\\')||p.startsWith('/'))return false;
 const parts=p.split('/');
 if(parts.length!==4)return false;
 const [team,folder,pid,file]=parts;
 return /^[0-9a-f-]{36}$/i.test(team)&&folder==='studio'&&/^[a-z0-9-]{6,64}$/i.test(pid)&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,140}$/.test(file);
}

export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const mode=req.body?.mode==='refine'?'refine':'analyze';
 const log=tracker('segment',req,{mode});
 const fail=(s,error,msg)=>{log.done({status:s,msg});return res.status(s).json({error})};
 const key=process.env.GEMINI_API_KEY,k={'x-goog-api-key':key||''},created=[];
 let cleaning=null;
 const cleanup=async()=>{const names=created.splice(0);await Promise.allSettled(names.map(n=>fetch(`${G}/v1beta/${n}`,{method:'DELETE',headers:k,signal:AbortSignal.timeout(5000)})))};
 try{
  const url=process.env.VITE_SUPABASE_URL,anon=process.env.VITE_SUPABASE_ANON_KEY;
  if(!url||!anon)return fail(503,'Studio is not configured yet.','config');
  const h={apikey:anon,Authorization:req.headers.authorization||''};
  // One request: the database rejects bad tokens, and returns a row only to team members.
  let m;try{m=await fetch(url+'/rest/v1/profiles?select=id&limit=1',{headers:h,signal:AbortSignal.timeout(5000)})}
  catch(e){log.warn('auth_failed',{err:e?.name||'Error'});return fail(503,'Could not verify your session. Try again.','auth')}
  if(!m.ok)return fail(401,'Sign in again.','auth');
  if(!(await m.json()).length)return fail(403,'Team members only.','forbidden');
  if(!key)return fail(503,'GEMINI_API_KEY is not set.','config');

  const body=req.body||{},refine=mode==='refine';
  const title=typeof body.title==='string'?body.title.trim().slice(0,120):'';
  const instruction=typeof body.instruction==='string'?body.instruction.trim().slice(0,600):'';
  const d=Number(body.duration),duration=Number.isFinite(d)&&d>0?Math.min(Math.round(d),MAX_DURATION):0;
  let before=null;
  if(refine){
   if(!instruction)return fail(400,'Describe what you want changed.','bad_request');
   if(!Array.isArray(body.segments)||!body.segments.length||JSON.stringify(body.segments).length>MAX_SEG_JSON)return fail(400,'Bad request.','bad_request');
   before=sanitizeSegments({summary:body.summary,segments:body.segments},{duration});
   if(!before.segments.length)return fail(400,'Bad request.','bad_request');
  }else if(!validPath(body.path))return fail(400,'Bad request.','bad_request');

  // Download the uploaded video from private storage with the caller's own token (RLS applies).
  let video=null;
  if(!refine){
   const p=body.path.split('/').map(encodeURIComponent).join('/');
   let v;
   try{v=await fetch(`${url}/storage/v1/object/authenticated/files/${p}`,{headers:h,signal:AbortSignal.timeout(45000)})}
   catch(e){log.warn('download_failed',{err:e?.name||'Error'});return fail(503,'Could not load the video from storage. Try again.','download')}
   if(!v.ok){
    if(v.body)v.body.cancel().catch(()=>{});
    if(v.status===400||v.status===404)return fail(404,'Video not found.','not_found');
    return fail(503,'Could not load the video from storage. Try again.','download');
   }
   if(+(v.headers.get('content-length')||0)>MAX_BYTES){if(v.body)v.body.cancel().catch(()=>{});return fail(413,'This video is over 200 MB. Compress it or use a shorter video.','too_big')}
   const type=(v.headers.get('content-type')||'video/mp4').split(';')[0].trim().toLowerCase();
   if(!/^video\//.test(type)&&type!=='application/octet-stream'){if(v.body)v.body.cancel().catch(()=>{});return fail(415,'Upload a video file (MP4, MOV or WebM).','bad_type')}
   let bytes;
   try{bytes=Buffer.from(await v.arrayBuffer())}
   catch(e){log.warn('download_failed',{err:e?.name||'Error'});return fail(503,'Could not load the video from storage. Try again.','download')}
   if(bytes.length>MAX_BYTES)return fail(413,'This video is over 200 MB. Compress it or use a shorter video.','too_big');
   if(!bytes.length)return fail(400,'The uploaded video is empty.','empty');
   video={bytes,type:type==='application/octet-stream'?'video/mp4':type};
   log.info('download',{bytes:bytes.length});
  }

  // Resumable upload to Gemini Files, then poll until the video is processed.
  async function uploadVideo(data,mime){
   const start=await fetch(G+'/upload/v1beta/files',{method:'POST',headers:{...k,'X-Goog-Upload-Protocol':'resumable','X-Goog-Upload-Command':'start','X-Goog-Upload-Header-Content-Length':String(data.length),'X-Goog-Upload-Header-Content-Type':mime,'Content-Type':'application/json'},body:'{"file":{}}',signal:AbortSignal.timeout(20000)});
   const u=start.headers.get('x-goog-upload-url');if(!u)throw new Error('Gemini upload did not start.');
   const up=await fetch(u,{method:'POST',headers:{'X-Goog-Upload-Offset':'0','X-Goog-Upload-Command':'upload, finalize'},body:data,signal:AbortSignal.timeout(45000)});
   if(!up.ok)throw new Error('Gemini upload failed.');
   let {file}=await up.json();if(!file?.name)throw new Error('Gemini upload failed.');created.push(file.name);
   for(let i=0;i<20&&file.state==='PROCESSING';i++){
    await sleep(1200);
    const r=await fetch(`${G}/v1beta/${file.name}`,{headers:k,signal:AbortSignal.timeout(10000)});
    if(!r.ok)break;
    file=await r.json();
   }
   if(file.state!=='ACTIVE')throw new Error('Video is still processing.');
   return file;
  }

  let parts;
  if(refine){
   parts=[{text:refinePrompt({title,instruction,summary:before.summary,segments:before.segments,duration})}];
  }else{
   let file;
   try{file=await uploadVideo(video.bytes,video.type)}
   catch(e){
    log.warn('upload_failed',{err:e?.message||e?.name||'Error'});
    const cleanP=(cleaning=cleanup());await cleanP;
    return fail(503,'The AI could not read this video. Try a smaller or shorter MP4 file.','upload');
   }
   parts=[{file_data:{mime_type:video.type,file_uri:file.uri}},{text:analyzePrompt({title,instruction,duration})}];
  }
  const uploaded=created.length;

  const generate=async cfg=>{
   for(const model of MODELS){const t0=Date.now();
    try{
     const a=await fetch(`${G}/v1beta/models/${model}:generateContent`,{method:'POST',headers:{...k,'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts}],...cfg}),signal:AbortSignal.timeout(30000)});
     if(a.ok){
      const text=(await a.json()).candidates?.[0]?.content?.parts?.map(p=>p.text||'').join('')||'';
      if(text){log.info('model_ok',{model,ms:Date.now()-t0,schema:!!cfg.generationConfig});return {text,model}}
     }else log.warn('model_http',{model,status:a.status,ms:Date.now()-t0});
    }catch(e){log.warn('model_failed',{model,ms:Date.now()-t0,err:e?.name||'Error'})}
   }
   return null;
  };

  // Preferred: JSON schema. If the model still returns non-JSON or unusable segments, retry once without the schema.
  let out=await generate({generationConfig:{responseMimeType:'application/json',responseSchema:SEGMENT_SCHEMA}});
  const data1=parseJson(out?.text),clean1=data1?sanitizeSegments(data1,{duration}):{summary:'',segments:[]};
  let clean=clean1;
  if(!clean.segments.length){
   const alt=await generate({});
   const data2=parseJson(alt?.text),clean2=data2?sanitizeSegments(data2,{duration}):null;
   if(clean2?.segments.length){clean=clean2;out=alt}
   else if(!out)out=alt;
  }
  // Cleanup of uploaded Gemini files is always awaited before replying.
  const cleanP=(cleaning=cleanup());
  if(!out){await cleanP;return fail(503,'The AI could not analyze this video. Try again shortly.','no_model')}
  if(!clean.segments.length){
   await cleanP;
   return refine
    ?fail(503,'The AI could not update the list. Try rephrasing your instruction.','no_segments')
    :fail(503,'No usable clip moments were found. Try a video with clearer speech or add direction.','no_segments');
  }
  await cleanP;
  const after=created.length,outDuration=duration||Math.max(0,...clean.segments.map(s=>Math.round(s.end)));
  log.done({status:200,segments:clean.segments.length,model:out.model,uploaded,cleaned:uploaded-after});
  return res.json({ok:true,summary:clean.summary,segments:clean.segments,duration:outDuration,model:out.model});
 }catch(e){
  log.error('unhandled',{err:e?.name||'Error'});
  if(cleaning)await cleaning.catch(()=>{});
  await cleanup();
  if(!res.headersSent)return fail(500,'Studio analysis failed. Try again.','error');
 }
}
