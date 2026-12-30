// Vercel function: keys stay on the server. Tries each model until one answers.
const P=[['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions','GEMINI_API_KEY',['gemini-3.5-flash-lite','gemini-3.1-flash-lite']],
['https://api.groq.com/openai/v1/chat/completions','GROQ_API_KEY',['openai/gpt-oss-120b','openai/gpt-oss-20b']]];
export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const url=process.env.VITE_SUPABASE_URL,headers={apikey:process.env.VITE_SUPABASE_ANON_KEY,Authorization:req.headers.authorization||''};
 const u=await fetch(url+'/auth/v1/user',{headers});if(!u.ok)return res.status(401).json({error:'Sign in again.'});
 const {id}=await u.json(),m=await fetch(`${url}/rest/v1/profiles?select=id&id=eq.${id}`,{headers});
 if(!m.ok||!(await m.json()).length)return res.status(403).json({error:'Team members only.'});
 const q=await fetch(url+'/rest/v1/rpc/use_ai',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'});
 if(!q.ok||!(await q.json()))return res.status(429).json({error:'Daily AI limit reached, or upgrade.sql has not been run.'});
 const {messages,tools}=req.body||{};
 if(!Array.isArray(messages)||JSON.stringify(req.body).length>60000)return res.status(400).json({error:'Request too large.'});
 for(const [api,env,models] of P){const key=process.env[env];if(!key)continue;
  for(const model of models){try{
   const r=await fetch(api,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model,messages,tools}),signal:AbortSignal.timeout(8000)});
   if(!r.ok){console.error(model,r.status);continue}
   const msg=(await r.json()).choices?.[0]?.message;
   if(msg?.content||msg?.tool_calls)return res.json({model,text:msg.content||'',calls:msg.tool_calls||[]});
  }catch(e){console.error(model,e.name)}}}
 res.status(503).json({error:'No AI model is available right now. Check the API keys or try again shortly.'});
}
