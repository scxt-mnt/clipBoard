import {useState,useEffect} from 'react';
import {sb} from './supabase';
export default function Invite(){
 const [role,setRole]=useState('editor'),[code,setCode]=useState(''),[note,setNote]=useState('');
 const [asks,setAsks]=useState([]);
 const loadAsks=async()=>{const {data}=await sb.from('requests').select('*');setAsks(data||[])};
 useEffect(()=>{loadAsks();const t=setInterval(loadAsks,15000);return()=>clearInterval(t)},[]);
 const decide=async(u,ok)=>{const {error}=await sb.rpc('decide',{u,ok});setNote(error?error.message:'');loadAsks()};
 const link=location.origin+'/?invite='+code;
 async function create(){
  const {data,error}=await sb.from('invites').insert({role}).select('code').single();
  if(error)return setNote(error.message);
  setCode(data.code);setNote('');
 }
 const copy=async t=>{try{await navigator.clipboard.writeText(t);setNote('Copied.')}catch{setNote('Press and hold the text to copy it.')}};
 return <>{asks.map(a=><div className="card" key={a.user_id}><b>{a.name}</b> wants to join as <b>{a.role}</b><div className="mut">{a.email}</div><div className="row"><button className="pri" onClick={()=>decide(a.user_id,true)}>Approve</button><button onClick={()=>decide(a.user_id,false)}>Decline</button></div></div>)}<div className="card"><b>Invite someone</b>
  <label>Role<select value={role} onChange={e=>{setRole(e.target.value);setCode('')}}><option value="editor">Editor</option><option value="owner">Owner (full access)</option></select></label>
  <button className="pri" onClick={create}>Create invite</button>
  {code&&<><p>Code: <b>{code}</b></p><p className="mut" style={{overflowWrap:'anywhere'}}>{link}</p><div className="row"><button onClick={()=>copy(link)}>Copy link</button><button onClick={()=>copy(code)}>Copy code</button></div><p className="mut">Works once and expires in 7 days.</p></>}
  {note&&<p className="mut">{note}</p>}
 </div></>;
}
