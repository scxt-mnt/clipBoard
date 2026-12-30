import {useEffect,useState,useRef,lazy,Suspense} from 'react';
import {sb} from './supabase';
import Campaign from './Campaign';
import Invite from './Invite';
import Install from './Install';
// Loaded only when first needed, so the app opens sooner.
const Assistant=lazy(()=>import('./Assistant')),Files=lazy(()=>import('./Files'));
// Keep an invite from the link while Google sign-in redirects away and back.
try{const i=new URLSearchParams(location.search).get('invite');if(i)localStorage.setItem('invite',i)}catch{}
const S=['Idea','Selected','Editing','Ready for review','Revision','Approved','Scheduled','Published'];
const NEXT=['Owner: select it','Editor: start editing','Editor: send for review','Owner: review the edit','Editor: apply revision','Owner: add headline and captions, then schedule','Owner: publish it','Done'];
const CHECK={Content:['Interesting moment selected','Dialogue/context verified','Opening is engaging','Clip has a coherent ending'],'Editing (editor)':['Unnecessary pauses removed','Jump cuts applied where needed','Slow zooms/punch-ins applied','Relevant B-roll added','Transitions are clean','Audio is clear','Visual continuity checked'],'Text work (owner)':['Fixed headline created','Captions/subtitles created','Caption sync checked','Text placement checked'],'Final review':['Correct aspect ratio','Export quality checked','No unwanted text or watermarks','Final video approved','Published URL added']};
const PLAY={Editor:['Preserve the original footage','Pace with jump cuts','Purposeful zooms','Relevant B-roll only','Clean transitions and audio','Export with no baked-in captions or headlines'],Owner:['Fixed headline','Captions and subtitles','Caption timing, typography and color'],Always:['Editing supports the message','No unnecessary effects','Keep the speaker’s meaning','Stay visually consistent']};
const ICON={home:'M3 11l9-8 9 8v10H3z',clips:'M3 5h18v14H3zM10 9l5 3-5 3z',calendar:'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',team:'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c1-8 15-8 16 0'};
const iso=d=>new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
const late=c=>c.status<7&&[c.deadline,c.pub].some(d=>d&&d<iso(new Date()));
const safe=u=>/^https:\/\//.test(u||'');
const formData=e=>{e.preventDefault();return Object.fromEntries(new FormData(e.target))};
const Field=({label,...p})=><label>{label}<input {...p}/></label>;

export default function App(){
 const [me,setMe]=useState(null),[data,setData]=useState({clips:[],team:[]}),[view,setView]=useState('home'),[cur,setCur]=useState(null),[msg,setMsg]=useState('');
 const [tab,setTab]=useState(''),[month,setMonth]=useState(new Date()),[day,setDay]=useState(''),[camp,setCamp]=useState(''),[q,setQ]=useState(''),[revise,setRevise]=useState(false),[sure,setSure]=useState(false),[here,setHere]=useState({}),presence=useRef(null);
 const [ready,setReady]=useState(false),[err,setErr]=useState(''),[busy,setBusy]=useState(false),[saving,setSaving]=useState(0),timer=useRef(null),[part,setPart]=useState('video');
 const {clips,team,campaigns=[]}=data,tid=team.find(t=>t.id===me)?.team_id;
 useEffect(()=>{if(!sb)return;sb.auth.getSession().then(r=>setMe(r.data.session?.user.id||''));
  const {data:a}=sb.auth.onAuthStateChange((_,s)=>setMe(s?.user.id||''));return()=>a.subscription.unsubscribe()},[]);
 async function enter(code){
  const {error}=code?await sb.rpc('join_team',{c:code}):{};
  if(error)setMsg(error.message);
  if(!error||/Invite|already/.test(error.message))try{localStorage.removeItem('invite')}catch{}
 }
 async function load(){
  const [p,c,k]=await Promise.all([sb.from('profiles').select('*'),sb.from('clips').select('*,comments(*),checks(*)'),sb.from('campaigns').select('*').order('name')]);
  const bad=p.error||c.error;
  if(bad){const why=navigator.onLine?'Couldn’t load your data: '+bad.message:'Couldn’t load your data: this device is offline.';setErr(why);setMsg(why);return}
  setErr('');setMsg(m=>m.startsWith('Couldn’t load')?'':m);
  if(k.error)setMsg('Campaigns are not set up yet. Run campaigns.sql in Supabase.');
  const next={team:p.data,clips:c.data,campaigns:k.data||[]};setData(next);setReady(true);
  try{localStorage.setItem('cb:'+me,JSON.stringify(next))}catch{}
 }
 // Saves and live updates share one timer, so a change reloads the data once.
 const refresh=()=>{clearTimeout(timer.current);timer.current=setTimeout(load,400)};
 useEffect(()=>{setReady(false);setErr('');if(!me){setData({clips:[],team:[]});return}
  try{const x=JSON.parse(localStorage.getItem('cb:'+me));if(x)setData(x)}catch{}
  let code=null;try{code=localStorage.getItem('invite')}catch{}
  enter(code).then(load);const later=refresh;
  const ch=sb.channel('all').on('postgres_changes',{event:'*',schema:'public'},later).subscribe(s=>s==='SUBSCRIBED'&&later());
  const poll=setInterval(load,180000);addEventListener('online',later);document.addEventListener('visibilitychange',later);
  return()=>{sb.removeChannel(ch);clearInterval(poll);clearTimeout(timer.current);removeEventListener('online',later);document.removeEventListener('visibilitychange',later)}},[me]);

 useEffect(()=>{if(!me||!tid)return;const ch=sb.channel('here:'+tid,{config:{presence:{key:me}}});presence.current=ch;
  ch.on('presence',{event:'sync'},()=>setHere({...ch.presenceState()})).subscribe(s=>s==='SUBSCRIBED'&&ch.track({clip:null}));return()=>{presence.current=null;sb.removeChannel(ch)}},[me,tid]);
 useEffect(()=>{presence.current?.track({clip:view==='clip'?cur:null})},[view,cur]);

 if(!sb)return <main>Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then rebuild.</main>;
 if(me===null)return <main>Loading…</main>;
 const toast=msg&&<div id="t" role="status" onClick={()=>setMsg('')}>{msg}</div>;
 if(!me)return <main className="gate"><h1>Clipboard</h1><p className="mut">Plan, edit and publish short clips with your team.</p><button className="pri" onClick={async()=>{const {error}=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin}});if(error)setMsg(error.message)}}>Continue with Google</button><Install/>{toast}</main>;
 const user=team.find(t=>t.id===me);
 const signOut=async()=>{try{localStorage.removeItem('cb:'+me)}catch{}await sb.auth.signOut({scope:'local'});setView('home')};
 if(!user&&!ready)return <main className="gate">{err?<><h1>Can’t reach your workspace</h1><p role="alert">{err}</p><button className="pri" onClick={load}>Try again</button><button onClick={signOut}>Use another account</button></>:<p>Loading your workspace…</p>}</main>;
 if(!user){const setup=async(fn,args)=>{setBusy(true);setMsg('');const {error}=await sb.rpc(fn,args);if(error)setMsg('That didn’t work: '+error.message);else await load();setBusy(false)};
  return <main className="gate"><h1>Set up your team</h1><p className="mut">Create a new team, or join one with an invite code.</p>
  <form className="card" onSubmit={e=>{const {name}=formData(e);setup('create_team',{team_name:name})}}><Field label="Team name" name="name" required maxLength={60} pattern=".*\S.*"/><button className="pri" disabled={busy}>Create team</button></form>
  <form className="card" onSubmit={e=>{const {code}=formData(e);setup('join_team',{c:code})}}><Field label="Invite code" name="code" required/><button disabled={busy}>Join team</button></form>
  <button onClick={signOut}>Use another account</button>{toast}</main>}
 const owner=user.role==='owner',mine=clips.filter(c=>owner||c.editor===me),name=id=>team.find(t=>t.id===id)?.name||'Unassigned';

 async function run(query){
  if(!navigator.onLine){setMsg('You are offline, so this was not saved.');return false}
  setSaving(n=>n+1);const {data:d,error}=await query;setSaving(n=>n-1);
  const bad=error||(Array.isArray(d)&&!d.length);
  setMsg(!bad?'':!error||error.message==='CONFLICT'?'Not saved: this clip changed or is no longer yours. Reopen it and redo your change.':'Not saved: '+error.message);
  refresh();return !bad;
 }
 const patch=(c,v,d)=>{for(const k of ['deadline','pub','editor'])if(d[k]==='')d[k]=null;const merge=row=>setData(s=>({...s,clips:s.clips.map(x=>x.id===c.id?{...x,...row}:x)}));
  if(navigator.onLine)merge(d);
  return run(fresh(sb.from('clips').update(d).eq('id',c.id).eq('version',v).select('*'))).then(ok=>{if(!ok)load();return ok});};
 // The saved row carries the new version number, so the next edit does not conflict.
 const fresh=q=>q.then(r=>{const row=r.data?.[0];if(row)setData(s=>({...s,clips:s.clips.map(x=>x.id===row.id?{...x,...row}:x)}));return r});
 const go=v=>{setView(v);setRevise(false);setSure(false);scrollTo(0,0)};
 const open=id=>{setCur(id);setPart('video');go('clip')};
 const Av=({id})=><span className="av" title={name(id)}>{id?name(id).split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase():'?'}</span>;
 const bar=c=><><div className="row mut"><span className="grow">{S[c.status]}</span>{Math.round(c.status/7*100)}%</div><div className="bar"><i style={{width:c.status/7*100+'%'}}/></div></>;
 const card=c=><button key={c.id} className="card tap" onClick={()=>open(c.id)}><b>{c.title}</b><div className="mut">{c.creator||'No creator'}{c.deadline&&' · due '+c.deadline}</div>{late(c)&&<b className="bad mut">Overdue </b>}{c.priority==='High'&&<b className="bad mut">● High priority</b>}<div><Av id={c.editor}/> <span className="mut">{c.checks.filter(k=>k.done).length}/{Object.values(CHECK).flat().length} checks</span></div><p className="mut">{NEXT[c.status]}</p>{bar(c)}</button>;
 const list=a=>a.length?<div className="grid">{a.map(card)}</div>:<p className="mut">No clips here.</p>;
 const editorSelect=v=><label>Editor<select name="editor" defaultValue={v||''}><option value="">Unassigned</option>{team.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>;
 const c=clips.find(x=>x.id===cur);
 const scoped=camp?mine.filter(x=>x.campaign_id===camp):mine;
 const campSelect=v=>campaigns.length>0&&<label>Campaign<select name="campaign_id" defaultValue={v||''}><option value="">None</option>{campaigns.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;
 let page;
 if(view==='home'){const act=scoped.filter(x=>x.status<7),today=iso(new Date()),due=act.filter(x=>late(x)||x.deadline===today||x.pub===today).length;
  const rank=x=>(late(x)?0:10)+(x.priority==='High'?0:5)+(owner?[5,6,7,0,4,1,2,9]:[5,1,2,4,0,6,7,9])[x.status];
  page=<><div className="row"><div className="grow mut">Hello, {user.name}</div>{owner&&<button className="round" aria-label="Add clip" onClick={()=>{go('clips');setTimeout(()=>{const d=document.querySelector('details');if(d)d.open=true})}}>+</button>}</div>
  <h1>You have<br/>{act.length} active clip{act.length!==1&&'s'}</h1><div className="card row"><span className="grow">{team.map(t=><Av key={t.id} id={t.id}/>)}</span><button onClick={()=>go('play')}>Playbook</button></div>
  <div className="banner">{due?due+' due today or overdue':'Nothing due today'}</div>
  {(()=>{const turn=act.filter(x=>owner?[0,3,5,6].includes(x.status):[1,2,4].includes(x.status)).sort((a,b)=>rank(a)-rank(b));return turn.length>0&&<><h2>Your turn ({turn.length})</h2>{turn.slice(0,3).map(x=><button key={x.id} className="card tap" onClick={()=>open(x.id)}><b>{x.title}</b><div className="mut">{NEXT[x.status].replace(/^\w+: /,'')}</div></button>)}<h2>All clips</h2></>})()}
  <div className="pills">{[['','All'],[2,'Editing'],[3,'For review'],[5,'Approved'],[7,'Published']].map(([k,t])=><button key={t} className={tab===k?'on':''} onClick={()=>setTab(k)}>{t} {k===''?act.length:scoped.filter(x=>x.status===k).length}</button>)}</div>
  {list((tab===''?act:scoped.filter(x=>x.status===tab)).sort((a,b)=>rank(a)-rank(b)))}
  <h2>Campaigns</h2><Campaign campaigns={campaigns} value={camp} onChange={setCamp} clips={scoped} owner={owner} late={late} save={d=>run(sb.from('campaigns').upsert(d).select())}/>
  {camp&&campaigns.find(x=>x.id===camp)&&<Suspense fallback={null}><Files key={camp} title="Rules and requirements" folder={`${user.team_id}/campaigns/${camp}`} accept=".pdf,.txt,.md,image/*" add={owner} owner={owner}/></Suspense>}</>}
 else if(view==='clips')page=<><h1>Clips</h1>{owner&&<details className="card"><summary>+ New clip</summary><form onSubmit={async e=>{const d=formData(e),f=e.target;d.editor||=null;d.deadline||=null;if('campaign_id' in d)d.campaign_id||=null;if(await run(sb.from('clips').insert(d).select('id')))f.reset()}}><Field label="Clip title" name="title" required/><Field label="Creator" name="creator"/><Field label="Source video link" name="source"/>{campSelect(camp)}{editorSelect()}<Field label="Deadline" name="deadline" type="date"/><button className="pri">Add clip</button></form></details>}<input type="search" placeholder="Search title or creator" aria-label="Search clips" value={q} onChange={e=>setQ(e.target.value)}/><p/>{list(mine.filter(x=>(x.title+' '+(x.creator||'')).toLowerCase().includes(q.toLowerCase())))}</>;
 else if(view==='clip'&&c){const move=(owner?[1,2,3,5,3,6,7]:{1:2,2:3,4:3})[c.status],checks=Object.fromEntries(c.checks.map(k=>[k.item,k.done]));
  const setStatus=s=>s===4?setRevise(true):patch(c,c.version,{status:s});
  page=<><div className="row"><button className="round" aria-label="Back" onClick={()=>go('clips')}>‹</button><b className="grow">Clip details</b></div><div className="card"><h2>{c.title}</h2>{bar(c)}{Object.entries(here).some(([id,p])=>id!==me&&p.some(x=>x.clip===c.id))&&<p><b>Also viewing: {Object.entries(here).filter(([id,p])=>id!==me&&p.some(x=>x.clip===c.id)).map(([id])=>name(id)).join(', ')}</b></p>}<p><b>Next: {NEXT[c.status]}</b></p>
  <div>Creator: {c.creator||'Not added'}</div><div>Editor: {name(c.editor)}</div>{[['Source',c.source],['Final video',c.final],['Published',c.url]].map(([t,u])=><div key={t} className="grow">{t}: {safe(u)?<a href={u} target="_blank" rel="noopener">Open</a>:u||'Not added'}</div>)}</div>
  <label>Status<select value={c.status} onChange={e=>setStatus(+e.target.value)}>{S.map((s,i)=>(owner||i===c.status||(c.status>0&&c.status<5&&(i===2||i===3)))&&<option key={s} value={i}>{s}</option>)}</select></label>
  {revise&&<form className="card" onSubmit={async e=>{const {text}=formData(e);if(await run(sb.rpc('request_revision',{clip:c.id,note:text,v:c.version})))setRevise(false)}}><label>What needs to change?<textarea name="text" required/></label><button className="pri">Send for revision</button></form>}
  <div className="pills tabs">{[['video','Video'],['feedback','Feedback ('+c.comments.length+')'],['checks','Checklist']].map(([k,t])=><button key={k} className={part===k?'on':''} aria-pressed={part===k} onClick={()=>setPart(k)}>{t}</button>)}</div>
  <div hidden={part!=='video'}><Suspense fallback={<p>Loading…</p>}><Files key={'f'+c.id} title="Video" folder={`${c.team_id}/clips/${c.id}`} accept="video/*" add owner={owner} clip={c.id} onDone={load}/></Suspense>
  <EditForm key={c.id} clip={c} owner={owner} patch={patch} editorSelect={editorSelect} campSelect={campSelect}/></div>
  <div hidden={part!=='feedback'}>{[...c.comments].sort((a,b)=>a.created_at.localeCompare(b.created_at)).map(k=><div className="card" key={k.id}><div className="mut">{name(k.author)}</div><div className="msg">{k.text}</div></div>)}
  <form className="row" onSubmit={async e=>{const {text}=formData(e),f=e.target;if(await run(sb.from('comments').insert({clip_id:c.id,text}).select('id')))f.reset()}}><input className="grow" name="text" required placeholder="00:08 - Replace the B-roll" aria-label="Comment"/><button>Post</button></form></div>
  <div hidden={part!=='checks'}>{Object.entries(CHECK).map(([g,items])=><div className="card" key={g}><b>{g}</b>{items.map(t=><label className="ck" key={t}><input type="checkbox" checked={!!(checks[t]||(t==='Published URL added'&&c.url))} disabled={!owner&&(g.startsWith('Text')||t==='Final video approved'||t==='Published URL added')} onChange={e=>{const row={clip_id:c.id,item:t,done:e.target.checked};setData(d=>({...d,clips:d.clips.map(x=>x.id===c.id?{...x,checks:[...x.checks.filter(k=>k.item!==t),row]}:x)}));run(sb.from('checks').upsert(row).select()).then(ok=>ok||load())}}/>{t}</label>)}</div>)}</div>
  {owner&&<p><button className="bad" onClick={async()=>{if(!sure)return setSure(true);if(await run(sb.from('clips').delete().eq('id',c.id).select('id')))go('clips')}}>{sure?'Tap again to delete':'Delete clip'}</button></p>}
  {move!==undefined&&<button className="pri act" onClick={()=>setStatus(move)}>Move to {S[move]}</button>}</>}
 else if(view==='calendar'){const y=month.getFullYear(),m=month.getMonth(),now=day?new Date(day+'T00:00'):new Date();
  const row=x=><div className="card" key={x.id}>{card(x)}<label>Publish date<input type="date" disabled={!owner} value={x.pub||''} onChange={e=>patch(x,x.version,{pub:e.target.value})}/></label></div>;
  const sec=(t,a)=>a.length>0&&<><h2>{t}</h2>{a.map(row)}</>;
  page=<><h1>{now.toLocaleString('en',{month:'long',day:'numeric'})}<br/>{now.toLocaleString('en',{weekday:'long'})}</h1>
  <div className="row"><button onClick={()=>setMonth(new Date(y,m-1,1))}>Previous</button><b className="grow">{month.toLocaleString('en',{month:'long',year:'numeric'})}</b><button onClick={()=>setMonth(new Date(y,m+1,1))}>Next</button></div>
  <div className="cal">{[...Array(new Date(y,m,1).getDay())].map((_,i)=><div key={'b'+i}/>)}{[...Array(new Date(y,m+1,0).getDate())].map((_,i)=>{const d=iso(new Date(y,m,i+1));return <button key={d} className={d===day?'sel':''} onClick={()=>setDay(day===d?'':d)}>{i+1}<br/>{mine.some(x=>x.pub===d)?'•':'\u00a0'}</button>})}</div>
  {day?sec(day,mine.filter(x=>x.pub===day))||<p className="mut">Nothing planned.</p>:<>{sec('Overdue',mine.filter(late))}{sec('Planned',mine.filter(x=>x.status<7&&!late(x)&&(x.pub||x.status>4)))}{sec('Published',mine.filter(x=>x.status===7))}</>}</>}
 else if(view==='team')page=<><h1>Team</h1>{team.map(t=>{const a=mine.filter(x=>x.editor===t.id&&x.status<7);return <div className="card row" key={t.id}><Av id={t.id}/><span className="grow"><b>{t.name}</b><div className="mut">{t.role}{(owner||t.id===me)&&` · ${a.length} active`}</div>{a.map(x=><div className="mut" key={x.id}>{x.title}: {S[x.status]}</div>)}</span>{(owner?t.id!==me:t.id===me)&&<button onClick={async()=>{if(sure!==t.id)return setSure(t.id);setSure(false);await run(sb.rpc('remove_member',{u:t.id}))}}>{sure===t.id?'Confirm':t.id===me?'Leave':'Remove'}</button>}</div>})}{owner&&<Invite/>}<Install/><button onClick={signOut}>Sign out</button></>;
 else if(view==='play')page=<><button onClick={()=>go('home')}>Back</button><h1>Editing playbook</h1>{Object.entries(PLAY).map(([t,a])=><div className="card" key={t}><b>{t}</b><ul>{a.map(x=><li key={x}>{x}</li>)}</ul></div>)}</>;
 else page=<p>This clip is no longer available.</p>;
 return <Suspense fallback={<main>Loading…</main>}><main>{Object.keys(here).some(id=>id!==me)&&<div className="mut">Online now: {Object.keys(here).filter(id=>id!==me).map(name).join(', ')}</div>}{page}</main>{saving>0&&<div className="saving" role="status">Saving…</div>}{toast}<Suspense fallback={null}><Assistant data={data} mine={mine} owner={owner} S={S} CHECK={CHECK} run={run} raised={view==='clip'} openClip={open}/></Suspense><nav>{Object.entries(ICON).map(([v,d])=>{const on=view===v||(v==='clips'&&view==='clip'),t=v[0].toUpperCase()+v.slice(1);return <button key={v} aria-label={t} className={on?'on':''} onClick={()=>go(v)}><svg viewBox="0 0 24 24"><path d={d}/></svg>{on&&t}</button>})}</nav></Suspense>;
}

// Keeps the version the person started editing from, so a newer remote change is never overwritten.
function EditForm({clip,owner,patch,editorSelect,campSelect}){
 const [base,setBase]=useState(clip),dirty=useRef(false);
 useEffect(()=>{if(!dirty.current)setBase(clip)},[clip.version]);
 const f=(k,label,type)=><Field label={label} name={k} type={type} defaultValue={base[k]||''}/>;
 return <form className="card" key={base.version} onChange={()=>dirty.current=true} onSubmit={async e=>{const d=formData(e);for(const k in d)if(d[k]===(base[k]||''))delete d[k];if(d.campaign_id==='')d.campaign_id=null;
   dirty.current=false;if(Object.keys(d).length&&!await patch(base,base.version,d))dirty.current=true}}>
  {f('final','Final video link')}{owner&&base.status===7&&f('url','Published URL')}
  <details><summary>More details</summary>{owner&&<>{f('title','Title')}{campSelect(base.campaign_id)}{f('creator','Creator')}{f('source','Source video')}{editorSelect(base.editor)}{f('deadline','Deadline','date')}{f('pub','Publish date','date')}{f('platform','Target platform')}{f('duration','Target duration')}<label>Priority<select name="priority" defaultValue={base.priority||'Normal'}><option>Normal</option><option>High</option><option>Low</option></select></label></>}<label>Notes<textarea name="notes" defaultValue={base.notes||''}/></label></details>
  <button className="pri">Save changes</button></form>;
}
