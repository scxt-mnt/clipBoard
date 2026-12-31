// Vercel function: answers one question using Google Search through Gemini.
export const config={maxDuration:60};
export const MODELS=['gemini-3.5-flash-lite','gemini-3.6-flash'];
export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const fail=(s,error)=>res.status(s).json({error});
 try{
  const url=process.env.VITE_SUPABASE_URL,anon=process.env.VITE_SUPABASE_ANON_KEY,key=process.env.GEMINI_API_KEY;
  if(!url||!anon)return fail(503,'Web search is not configured yet.');
  const h={apikey:anon,Authorization:req.headers.authorization||''};
  // One request: the database rejects bad tokens, and returns a row only to team members.
  let m;try{m=await fetch(url+'/rest/v1/profiles?select=id&limit=1',{headers:h,signal:AbortSignal.timeout(5000)})}
  catch(e){console.error('research auth',e?.name||'error');return fail(503,'Could not verify your session. Try again.')}
  if(!m.ok)return fail(401,'Sign in again.');
  if(!(await m.json()).length)return fail(403,'Team members only.');
  const q=String(req.body?.question||'').trim().slice(0,1000);if(!key||!q)return fail(400,'Web search needs GEMINI_API_KEY and a question.');
  for(const model of MODELS){try{
   const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:'POST',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},signal:AbortSignal.timeout(18000),
    body:JSON.stringify({tools:[{google_search:{}}],contents:[{parts:[{text:`Today is ${new Date().toISOString().slice(0,10)}. Search the web and answer briefly for a short-video team: ${q}`}]}]})});
   if(!r.ok){console.error(model,r.status);continue}
   const c=(await r.json()).candidates?.[0],text=c?.content?.parts?.map(p=>p.text||'').join(''),g=c?.groundingMetadata;
   if(text)return res.json({text,sources:(g?.groundingChunks||[]).map(x=>x.web).filter(Boolean).slice(0,6),suggestions:g?.searchEntryPoint?.renderedContent||''});
  }catch(e){console.error(model,e?.name||'error')}}
  return fail(503,'Web search is unavailable right now.');
 }catch(e){console.error('research error',e?.name||'error');if(!res.headersSent)return fail(500,'Web search failed. Try again.');}
}
