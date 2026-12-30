import {useState,useEffect} from 'react';
import {sb} from './supabase';
export default function Invite(){
 const [role,setRole]=useState('editor'),[code,setCode]=useState(''),[note,setNote]=useState('');
 const [open,setOpen]=useState([]),[busy,setBusy]=useState(false);
 const loadOpen=async()=>{try{const {data,error}=await sb.from('invites').select('*').is('used_by',null);if(error)setNote(error.message);else setOpen(data||[])}catch(e){setNote('Could not load invites: '+(e?.message||'try again.'))}};
 useEffect(()=>{loadOpen()},[code]);
 const cancel=async c=>{
  if(busy)return;setBusy(true);
  try{const {error}=await sb.from('invites').delete().eq('code',c);setNote(error?error.message:'Invite cancelled.');if(c===code)setCode('');await loadOpen()}
  catch(e){setNote('Could not cancel invite: '+(e?.message||'try again.'))}
  finally{setBusy(false)}
 };
 const link=location.origin+'/?invite='+code;
 async function create(){
  if(busy)return;setBusy(true);setNote('');
  try{const {data,error}=await sb.from('invites').insert({role}).select('code').single();if(error)setNote(error.message);else if(data?.code)setCode(data.code)}
  catch(e){setNote('Could not create invite: '+(e?.message||'try again.'))}
  finally{setBusy(false)}
 }
 const copy=async t=>{try{await navigator.clipboard.writeText(t);setNote('Copied.')}catch{setNote('Press and hold the link to copy it.')}};
 return <section className="card invite"><h2>Invite someone</h2>
  <label>Role<select value={role} disabled={busy} onChange={e=>{setRole(e.target.value);setCode('')}}><option value="editor">Editor</option><option value="owner">Owner (full access)</option></select></label>
  <button type="button" className="pri" onClick={create} disabled={busy}>{busy?'Working…':'Create invite'}</button>
  {code&&<div className="invite-result"><div className="row"><span className="mut grow">Invite code</span><b>{code}</b></div><p className="mut invite-link">{link}</p><button type="button" onClick={()=>copy(link)}>Copy invite link</button><p className="mut">Works once and expires in 7 days.</p></div>}
  {open.length>0&&<><h3>Pending invites</h3>{open.map(i=><div className="row invite-row" key={i.code}><span className="grow mut">{i.code} · {i.role}</span><button type="button" className="small-btn" onClick={()=>cancel(i.code)} disabled={busy}>Cancel</button></div>)}</>}
  {note&&<p className="mut" role="status">{note}</p>}
 </section>;
}
