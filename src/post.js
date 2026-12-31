// JSON POST with a Supabase access token, a hard timeout and optional external cancellation.
// Kept free of app imports so it can be unit-tested without a browser environment.
export async function postJson(url,body,{timeout=30000,timeoutMessage='The request timed out. Try again.',signal,session}={}){
 if(!session)throw new Error('Sign in again.');
 const token=await session();
 const ctl=new AbortController(),onAbort=()=>ctl.abort(),t=setTimeout(()=>ctl.abort(),timeout);
 if(signal){if(signal.aborted)ctl.abort();else signal.addEventListener('abort',onAbort,{once:true})}
 try{
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),signal:ctl.signal});
  const j=await r.json().catch(()=>({error:'The server did not answer.'}));
  if(!r.ok)throw new Error(j?.error||'The request failed.');
  return j;
 }catch(e){
  if(e?.name==='AbortError')throw new Error(signal?.aborted?'Cancelled.':timeoutMessage);
  if(e instanceof TypeError)throw new Error('Could not reach the server. Check your connection and try again.');
  throw e;
 }finally{clearTimeout(t);signal?.removeEventListener('abort',onAbort)}
}
