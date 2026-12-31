// Vercel function: keys stay on the server. Tries each model until one answers.
export const config={maxDuration:20};
export const P=[['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions','GEMINI_API_KEY',['gemini-3.5-flash-lite','gemini-3.1-flash-lite']],
['https://api.groq.com/openai/v1/chat/completions','GROQ_API_KEY',['openai/gpt-oss-120b','openai/gpt-oss-20b']]];
export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const fail=(s,error)=>res.status(s).json({error});
 try{
  const url=process.env.VITE_SUPABASE_URL,anon=process.env.VITE_SUPABASE_ANON_KEY;
  if(!url||!anon)return fail(503,'The assistant is not configured yet.');
  const headers={apikey:anon,Authorization:req.headers.authorization||''};
  // One request: the database rejects bad tokens, and returns a row only to team members.
  let m;try{m=await fetch(url+'/rest/v1/profiles?select=id&limit=1',{headers,signal:AbortSignal.timeout(5000)})}
  catch(e){console.error('chat auth',e?.name||'error');return fail(503,'Could not verify your session. Try again.')}
  if(!m.ok)return fail(401,'Sign in again.');
  if(!(await m.json()).length)return fail(403,'Team members only.');
  const {messages,tools}=req.body||{};
  if(!Array.isArray(messages)||JSON.stringify(req.body||{}).length>150000)return fail(400,'Request too large.');
  // Ask both providers at once and take whichever answers first. Second-choice models only if both fail.
  for(let i=0;i<2;i++){const stop=new AbortController();
   const tries=P.filter(([,env])=>process.env[env]).map(async([api,env,models])=>{const model=models[i];
    const r=await fetch(api,{method:'POST',headers:{Authorization:'Bearer '+process.env[env],'Content-Type':'application/json'},body:JSON.stringify({model,messages,tools,reasoning_effort:'low'}),signal:AbortSignal.any([stop.signal,AbortSignal.timeout(8000)])});
    if(!r.ok){console.error(model,r.status);throw new Error(model)}
    const msg=(await r.json()).choices?.[0]?.message;
    if(!msg?.content&&!msg?.tool_calls)throw new Error(model);
    return {model,text:msg.content||'',calls:msg.tool_calls||[]};});
   try{const out=await Promise.any(tries);stop.abort();return res.json(out)}catch{}}
  return fail(503,'No AI model is available right now. Check the API keys or try again shortly.');
 }catch(e){console.error('chat error',e?.name||'error');if(!res.headersSent)return fail(500,'The assistant failed. Try again.');}
}
