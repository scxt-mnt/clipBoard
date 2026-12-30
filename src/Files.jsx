import {useEffect,useState} from 'react';
import {sb} from './supabase';
export default function Files({folder,title,hint,empty='No files yet.',accept,add,owner,clip,onDone,onReviewed,maxFiles,maxMb}){
 const [files,setFiles]=useState([]),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[sure,setSure]=useState('');
 const box=()=>sb.storage.from('files');
 const load=async()=>{const {data,error}=await box().list(folder,{sortBy:{column:'created_at',order:'desc'}});if(error)setNote(error.message);else setFiles(data||[])};
 useEffect(()=>{load()},[folder]);
 async function review(path){
  setBusy(true);setNote('AI is reviewing the video. This can take a minute…');
  try{const {data}=await sb.auth.getSession();
   const r=await fetch('/api/review',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},body:JSON.stringify({clip,path})});
   const j=await r.json().catch(()=>({error:'The review timed out or is not deployed.'}));
   if(r.ok){const n=j.checked?.length||0;setNote('Review added under Feedback.'+(n?` ${n} checklist item${n===1?'':'s'} ticked automatically.`:''));onDone?.();onReviewed?.({checked:n})}else setNote(j.error||'Review failed.');
  }catch{setNote('Could not reach the reviewer.')}
  setBusy(false);
 }
 async function upload(e){
  const f=e.target.files[0];e.target.value='';if(!f)return;
  if(!navigator.onLine)return setNote('You are offline, so the file was not uploaded.');
  if(maxFiles&&files.length>=maxFiles)return setNote(`You can upload up to ${maxFiles} files here. Delete one first.`);
  if(maxMb&&f.size>maxMb*1048576)return setNote(`Choose a file under ${maxMb} MB.`);
  setBusy(true);setNote('Uploading…');
  const path=`${folder}/${Date.now()}-${f.name.replace(/[^\w.-]+/g,'_')}`,{error}=await box().upload(path,f);
  setBusy(false);if(error)return setNote(/size|large|exceed/i.test(error.message)?'Supabase rejected this file as too large for your plan or storage settings.':error.message);
  await load();if(clip)await review(path);else setNote('Uploaded.')
 }
 const download=async n=>{const {data,error}=await box().createSignedUrl(`${folder}/${n}`,60,{download:true});if(error)setNote(error.message);else location.assign(data.signedUrl)};
 const remove=async n=>{if(sure!==n)return setSure(n);const {error}=await box().remove([`${folder}/${n}`]);setNote(error?'Delete failed: '+error.message:'Deleted.');setSure('');load()};
 const full=maxFiles&&files.length>=maxFiles;
 return <section className="card files" aria-busy={busy}>
  <div className="row files-head"><b className="grow">{title}</b>{files.length>0&&<span className="mut">{files.length}{maxFiles?` / ${maxFiles}`:''} file{files.length!==1?'s':''}</span>}</div>
  {hint&&<p className="mut files-hint">{hint}</p>}
  {files.length===0?<p className="mut file-empty">{empty}</p>:<div className="file-list">{files.map(f=><div className="file-row" key={f.name}><span className="grow file-name">{f.name.replace(/^\d+-/,'')}</span><div className="row file-actions"><button type="button" className="small-btn" onClick={()=>download(f.name)}>Download</button>{clip&&<button type="button" className="small-btn" disabled={busy} onClick={()=>review(`${folder}/${f.name}`)}>AI review</button>}{owner&&<button type="button" className="small-btn danger-ghost" onClick={()=>remove(f.name)}>{sure===f.name?'Confirm delete':'Delete'}</button>}</div></div>)}</div>}
  {add&&!full&&<label className="file-add"><span>{accept?.startsWith('video')?'Upload video':'Upload file'}</span><input type="file" accept={accept} disabled={busy} onChange={upload}/></label>}
  {add&&full&&<p className="mut files-note">Maximum of {maxFiles} files reached. Delete one to upload another.</p>}
  {note&&<p className="mut files-note" role="status">{note}</p>}
 </section>;
}
