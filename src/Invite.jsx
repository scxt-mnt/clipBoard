import {useState} from 'react';
import {sb} from './supabase';
export default function Invite(){
 const [role,setRole]=useState('editor'),[code,setCode]=useState(''),[note,setNote]=useState('');
 const link=location.origin+'/?invite='+code;
 async function create(){
  const {data,error}=await sb.from('invites').insert({role}).select('code').single();
  if(error)return setNote(error.message);
  setCode(data.code);setNote('');
 }
 const copy=async t=>{try{await navigator.clipboard.writeText(t);setNote('Copied.')}catch{setNote('Press and hold the text to copy it.')}};
 return <><div className="card"><b>Invite someone</b>
  <label>Role<select value={role} onChange={e=>{setRole(e.target.value);setCode('')}}><option value="editor">Editor</option><option value="owner">Owner (full access)</option></select></label>
  <button className="pri" onClick={create}>Create invite</button>
  {code&&<><p>Code: <b>{code}</b></p><p className="mut" style={{overflowWrap:'anywhere'}}>{link}</p><div className="row"><button onClick={()=>copy(link)}>Copy link</button><button onClick={()=>copy(code)}>Copy code</button></div><p className="mut">Works once and expires in 7 days.</p></>}
  {note&&<p className="mut">{note}</p>}
 </div></>;
}
