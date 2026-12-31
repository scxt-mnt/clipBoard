// Vercel function: keys stay on the server. Tries each model until one answers.
import {tracker} from '../lib/log.js';
export const config={maxDuration:20};
export const P=[['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions','GEMINI_API_KEY',['gemini-3.5-flash-lite','gemini-3.1-flash-lite']],
['https://api.groq.com/openai/v1/chat/completions','GROQ_API_KEY',['openai/gpt-oss-120b','openai/gpt-oss-20b']]];
export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const log=tracker('chat',req);
 const fail=(s,error,msg)=>{log.done({status:s,msg});return res.status(s).json({error})};
 try{
  const url=process.env.VITE_SUPABASE_URL,anon=process.env.VITE_SUPABASE_ANON_KEY;
  if(!url||!anon)return fail(503,'The assistant is not configured yet.','config');
  const headers={apikey:anon,Authorization:req.headers.authorization||''};
  // One request: the database rejects bad tokens, and returns a row only to team members.
  let m;try{m=await fetch(url+'/rest/v1/profiles?select=id&limit=1',{headers,signal:AbortSignal.timeout(5000)})}
  catch(e){log.warn('auth_failed',{err:e?.name||'Error'});return fail(503,'Could not verify your session. Try again.','auth')}
  if(!m.ok)return fail(401,'Sign in again.','auth');
  if(!(await m.json()).length)return fail(403,'Team members only.','forbidden');
  const {messages,tools}=req.body||{};
  if(!Array.isArray(messages)||JSON.stringify(req.body||{}).length>150000)return fail(400,'Request too large.','bad_request');
  // Ask both providers at once and take whichever answers first. Second-choice models only if both fail.
  for(let i=0;i<2;i++){const stop=new AbortController(),t0=Date.now();
   const tries=P.filter(([,env])=>process.env[env]).map(async([api,env,models])=>{const model=models[i];
    try{
     const r=await fetch(api,{method:'POST',headers:{Authorization:'Bearer '+process.env[env],'Content-Type':'application/json'},body:JSON.stringify({model,messages,tools,reasoning_effort:'low'}),signal:AbortSignal.any([stop.signal,AbortSignal.timeout(8000)])});
     if(!r.ok){log.warn('provider_http',{model,status:r.status,ms:Date.now()-t0});throw new Error(model)}
     const msg=(await r.json()).choices?.[0]?.message;
     if(!msg?.content&&!msg?.tool_calls)throw new Error(model);
     return {model,text:msg.content||'',calls:msg.tool_calls||[]};
    }catch(e){if(e?.name!=='AbortError')log.warn('provider_failed',{model,ms:Date.now()-t0,err:e?.name||'Error'});throw e}
   });
   try{const out=await Promise.any(tries);stop.abort();log.done({status:200,model:out.model,attempt:i});return res.json(out)}catch{}}
  return fail(503,'No AI model is available right now. Check the API keys or try again shortly.','no_provider');
 }catch(e){log.error('unhandled',{err:e?.name||'Error'});if(!res.headersSent)return fail(500,'The assistant failed. Try again.','error');}
}
