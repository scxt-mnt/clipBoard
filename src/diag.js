// Lightweight client diagnostics: a bounded session log plus console warnings.
// Never includes clip text, prompts or emails; values are short scalars only.
const KEY='cb:diag',MAX=25;
const buf=[];
const clean=data=>{
 const o={};
 for(const [k,v] of Object.entries(data||{})){
  if(typeof v==='number'||typeof v==='boolean'||v==null)o[k]=v;
  else if(typeof v==='string'&&/^[\w .:-]{0,80}$/.test(v))o[k]=v;
  else if(Array.isArray(v))o[k]=v.filter(x=>typeof x==='number'||typeof x==='string').slice(0,8).map(x=>String(x).slice(0,60));
 }
 return o;
};
export function diag(event,data={}){
 const entry={t:new Date().toISOString(),event,...clean(data)};
 buf.push(entry);if(buf.length>MAX)buf.shift();
 try{sessionStorage.setItem(KEY,JSON.stringify(buf))}catch{}
 try{console.warn('[clipboard]',event,entry)}catch{}
}
export function recentDiag(){
 try{const x=JSON.parse(sessionStorage.getItem(KEY)||'[]');return Array.isArray(x)?x:buf.slice()}catch{return buf.slice()}
}
let watching=false;
export function watchErrors(){
 if(watching||typeof window==='undefined')return;watching=true;
 addEventListener('error',e=>{if(e?.message)diag('window_error',{message:String(e.message).slice(0,120),source:String(e.filename||'').split('/').pop().slice(0,60),line:e.lineno})});
 addEventListener('unhandledrejection',e=>{const r=e?.reason;diag('unhandled_rejection',{message:String(r?.message||r||'unknown').slice(0,120),name:String(r?.name||'')})});
 addEventListener('offline',()=>diag('offline'));
 addEventListener('online',()=>diag('online'));
}
