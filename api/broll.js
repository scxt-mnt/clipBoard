// Vercel function: keyword B-roll search. Returns grouped video/image results from free-license sources.
import {tracker} from '../lib/log.js';
import {searchBroll,normalizeKeywords,normalizeType} from '../lib/broll.js';
export const config={maxDuration:30};

export default async function handler(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const log=tracker('broll',req);
 const fail=(s,error,msg)=>{log.done({status:s,msg});return res.status(s).json({error})};
 try{
  const url=process.env.VITE_SUPABASE_URL,anon=process.env.VITE_SUPABASE_ANON_KEY;
  if(!url||!anon)return fail(503,'B-roll search is not configured yet.','config');
  const h={apikey:anon,Authorization:req.headers.authorization||''};
  // One request: the database rejects bad tokens, and returns a row only to team members.
  let m;try{m=await fetch(url+'/rest/v1/profiles?select=id&limit=1',{headers:h,signal:AbortSignal.timeout(5000)})}
  catch(e){log.warn('auth_failed',{err:e?.name||'Error'});return fail(503,'Could not verify your session. Try again.','auth')}
  if(!m.ok)return fail(401,'Sign in again.','auth');
  if(!(await m.json()).length)return fail(403,'Team members only.','forbidden');
  const body=req.body||{};
  const keywords=normalizeKeywords(Array.isArray(body.keywords)?body.keywords:body.query||body.keywords||'');
  if(!keywords.length)return fail(400,'Add at least one keyword.','bad_request');
  const type=normalizeType(body.type),out=await searchBroll({keywords,type,limit:6,log});
  const items=out.groups.reduce((n,g)=>n+g.items.length,0);
  log.done({status:200,type,keywords:keywords.length,items,errors:out.errors});
  return res.json(out);
 }catch(e){
  log.error('unhandled',{err:e?.name||'Error'});
  if(!res.headersSent)return fail(500,'B-roll search failed. Try again.','error');
 }
}
