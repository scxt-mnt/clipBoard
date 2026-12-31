// Structured single-line JSON logs for serverless handlers.
// Never log tokens, user questions, clip text, prompts, or raw provider error bodies.
let seq=0;

export function requestId(req){
 const h=req?.headers||{};
 return String(h['x-vercel-id']||h['x-request-id']||'').slice(0,80)||`r${Date.now().toString(36)}-${(++seq).toString(36)}`;
}

export function logEvent(level,event,fields={}){
 let line;
 try{line=JSON.stringify({ts:new Date().toISOString(),level,event,...fields})}
 catch{line=JSON.stringify({ts:new Date().toISOString(),level,event,note:'unserializable fields'})}
 if(level==='error')console.error(line);
 else if(level==='warn')console.warn(line);
 else console.log(line);
}

// Per-request tracker: every event carries the request id and elapsed milliseconds.
export function tracker(event,req,extra={}){
 const rid=requestId(req),t0=Date.now();
 const emit=(level,msg,fields={})=>logEvent(level,event,{rid,ms:Date.now()-t0,msg,...extra,...fields});
 return {
  rid,
  info:(msg,fields)=>emit('info',msg,fields),
  warn:(msg,fields)=>emit('warn',msg,fields),
  error:(msg,fields)=>emit('error',msg,fields),
  done:(fields)=>{const ms=Date.now()-t0;emit('info','done',{ms,...fields})}
 };
}

// Timing helper for provider calls; returns the value and records ok/status without response content.
export async function attempt(log,label,fn){
 const t0=Date.now();
 try{const out=await fn();log.info(label,{ms:Date.now()-t0,ok:true,...(out&&typeof out==='object'?out:null)});return out}
 catch(e){log.warn(label,{ms:Date.now()-t0,ok:false,err:e?.name||'Error'});throw e}
}
