// Vercel function: answers one question using Google Search through Gemini.
export const config={maxDuration:60};
export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const url=process.env.VITE_SUPABASE_URL,key=process.env.GEMINI_API_KEY,h={apikey:process.env.VITE_SUPABASE_ANON_KEY,Authorization:req.headers.authorization||''};
 const u=await fetch(url+'/auth/v1/user',{headers:h});if(!u.ok)return res.status(401).json({error:'Sign in again.'});
 const {id}=await u.json(),m=await fetch(`${url}/rest/v1/profiles?select=id&id=eq.${id}`,{headers:h});
 if(!m.ok||!(await m.json()).length)return res.status(403).json({error:'Team members only.'});
 const q=String(req.body?.question||'').slice(0,1000);if(!key||!q)return res.status(400).json({error:'Web search needs GEMINI_API_KEY and a question.'});
 for(const model of ['gemini-3.5-flash-lite','gemini-3.6-flash']){try{
  const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:'POST',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},signal:AbortSignal.timeout(18000),
   body:JSON.stringify({tools:[{google_search:{}}],contents:[{parts:[{text:`Today is ${new Date().toISOString().slice(0,10)}. Search the web and answer briefly for a short-video team: ${q}`}]}]})});
  if(!r.ok){console.error(model,r.status);continue}
  const c=(await r.json()).candidates?.[0],text=c?.content?.parts?.map(p=>p.text||'').join(''),g=c?.groundingMetadata;
  if(text)return res.json({text,sources:(g?.groundingChunks||[]).map(x=>x.web).filter(Boolean).slice(0,6),suggestions:g?.searchEntryPoint?.renderedContent||''});
 }catch(e){console.error(model,e.name)}}
 res.status(503).json({error:'Web search is unavailable right now.'});
}
