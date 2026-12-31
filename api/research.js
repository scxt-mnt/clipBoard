// Vercel function: web research. Tries Google Search grounding through Gemini first; when that is
// unavailable (for example grounding quota exhausted), searches DuckDuckGo + Bing, scrapes the top pages
// safely and has Gemini summarize them. If the model is also unavailable, returns the raw result digest.
import {tracker} from '../lib/log.js';
import {geminiGrounded,geminiAnswer,gatherResearch,digestAnswer,GROUNDED_MODELS,TEXT_MODELS} from '../lib/web.js';
export const config={maxDuration:60};
export const MODELS=GROUNDED_MODELS;
// After a grounding quota/auth failure, skip that path for a while in this warm instance to keep research fast.
let groundingDownUntil=0;
export function resetGroundingBackoff(){groundingDownUntil=0}

export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const log=tracker('research',req);
 const fail=(s,error,msg)=>{log.done({status:s,msg});return res.status(s).json({error})};
 try{
  const url=process.env.VITE_SUPABASE_URL,anon=process.env.VITE_SUPABASE_ANON_KEY,key=process.env.GEMINI_API_KEY;
  if(!url||!anon)return fail(503,'Web search is not configured yet.','config');
  const h={apikey:anon,Authorization:req.headers.authorization||''};
  // One request: the database rejects bad tokens, and returns a row only to team members.
  let m;try{m=await fetch(url+'/rest/v1/profiles?select=id&limit=1',{headers:h,signal:AbortSignal.timeout(5000)})}
  catch(e){log.warn('auth_failed',{err:e?.name||'Error'});return fail(503,'Could not verify your session. Try again.','auth')}
  if(!m.ok)return fail(401,'Sign in again.','auth');
  if(!(await m.json()).length)return fail(403,'Team members only.','forbidden');
  const q=String(req.body?.question||'').trim().slice(0,1000);if(!key||!q)return fail(400,'Web search needs GEMINI_API_KEY and a question.','bad_request');

  // 1) Gemini + Google Search grounding (richest answer when the key's grounding quota is available).
  if(Date.now()>=groundingDownUntil){
   const g=await geminiGrounded(q,{key,models:GROUNDED_MODELS,timeout:15000,log});
   if(g.text){log.done({status:200,mode:'grounded',sources:g.sources?.length||0});return res.json({text:g.text,sources:g.sources||[],suggestions:g.suggestions||'',mode:'grounded'})}
   if(g.quota){groundingDownUntil=Date.now()+10*60*1000;log.warn('grounding_backoff',{minutes:10})}
  }

  // 2) Direct web search + page scraping, summarized by Gemini (no grounding tool needed).
  const {results,scraped}=await gatherResearch(q,{pages:3,log});
  log.info('search',{results:results.length,scraped});
  if(!results.length)return fail(503,'Web search is unavailable right now.','no_results');
  const sources=results.slice(0,6).map(r=>({uri:r.url,title:r.title}));
  const text=await geminiAnswer(q,results,{key,models:TEXT_MODELS,timeout:14000,log})||digestAnswer(q,results);
  const mode=text.startsWith('Top web results for ')?'snippets':'web';
  log.done({status:200,mode,sources:sources.length});
  return res.json({text,sources,suggestions:'',mode});
 }catch(e){log.error('unhandled',{err:e?.name||'Error'});if(!res.headersSent)return fail(500,'Web search failed. Try again.','error');}
}
