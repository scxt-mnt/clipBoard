import {useEffect,useState} from 'react';
import {sb} from './supabase';
export default function Files({folder,title,accept,add,owner,clip,onDone}){
 const [files,setFiles]=useState([]),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[sure,setSure]=useState('');
 const box=()=>sb.storage.from('files');
 const load=async()=>{const {data,error}=await box().list(folder,{sortBy:{column:'created_at',order:'desc'}});if(error)setNote(error.message);else setFiles(data)};
 useEffect(()=>{load()},[folder]);
 async function review(path){
  setBusy(true);setNote('AI is watching the video. This can take a minute…');
  try{const {data}=await sb.auth.getSession();
   const r=await fetch('/api/review',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},body:JSON.stringify({clip,path})});
   const j=await r.json().catch(()=>({error:'The review timed out or is not deployed.'}));
   setNote(r.ok?'Review added under Feedback.':j.error);if(r.ok)onDone?.()}
  catch{setNote('Could not reach the reviewer.')}
  setBusy(false);
 }
 async function upload(e){
  const f=e.target.files[0];e.target.value='';if(!f)return;
  setBusy(true);setNote('Uploading…');
  const path=`${folder}/${Date.now()}-${f.name.replace(/[^\w.-]+/g,'_')}`,{error}=await box().upload(path,f);
  setBusy(false);if(error)return setNote(/size|large|exceed/i.test(error.message)?'Supabase rejected this file as too large for your plan or storage settings.':error.message);
  setNote('Uploaded.');await load();if(clip)await review(path);
 }
 const download=async n=>{const {data,error}=await box().createSignedUrl(`${folder}/${n}`,60,{download:true});if(error)setNote(error.message);else location.assign(data.signedUrl)};
 const remove=async n=>{if(sure!==n)return setSure(n);const {error}=await box().remove([`${folder}/${n}`]);setNote(error?error.message:'');load()};
 return <div className="card"><b>{title}</b>
  {files.map(f=><div className="row" key={f.name}><span className="grow">{f.name.replace(/^\d+-/,'')}</span><button onClick={()=>download(f.name)}>Download</button>{clip&&<button disabled={busy} onClick={()=>review(`${folder}/${f.name}`)}>AI review</button>}{owner&&<button onClick={()=>remove(f.name)}>{sure===f.name?'Confirm':'Delete'}</button>}</div>)}
  {add&&<label>Add file<input type="file" accept={accept} disabled={busy} onChange={upload}/></label>}
  {note&&<p className="mut" role="status">{note}</p>}</div>;
}
