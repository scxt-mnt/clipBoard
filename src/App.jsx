import {useEffect,useState,useRef,lazy,Suspense,useMemo,useCallback,useDeferredValue,memo} from 'react';
import {sb} from './supabase';
import {diag} from './diag';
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
const VIEWS=['home','clips','calendar','team','play'];
// Views are mirrored in the URL hash so browser back works and refreshes keep the page.
const readHash=()=>{
 const [v,id]=location.hash.replace(/^#\/?/,'').split('/');
 if(v==='clip'&&id)return {view:'clip',id:decodeURIComponent(id)};
 return {view:VIEWS.includes(v)?v:'home',id:null};
};
const hashFor=(view,id)=>view==='home'?'#/':view==='clip'?'#/clip/'+encodeURIComponent(id):'#/'+view;
const TOTAL_CHECKS=Object.values(CHECK).flat().length;
// Cards only re-render when their own clip or the team changes, so filtering/searching a long list stays cheap.
const ClipCard=memo(function ClipCard({c,team,onOpen}){
 const done=c.checks.filter(k=>k.done).length,nm=c.editor?(team.find(t=>t.id===c.editor)?.name||'Unassigned'):'';
 return <button type="button" className="card tap clip-card" onClick={()=>onOpen(c.id)}>
  <span className="row clip-top"><b className="grow">{c.title}</b>{late(c)&&<span className="tag tag-bad">Overdue</span>}{c.priority==='High'&&<span className="tag">High</span>}</span>
  <span className="mut clip-meta">{S[c.status]} · {c.creator||'No creator'}{c.deadline?' · Due '+c.deadline:''}</span>
  <span className="row clip-foot"><span className="av" title={nm||'Unassigned'}>{c.editor?nm.split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase():'?'}</span><span className="mut grow">{c.editor?nm:'Unassigned'}</span><span className="mut">{done}/{TOTAL_CHECKS} checks</span></span>
  <span className="bar" aria-hidden="true"><i style={{width:c.status/7*100+'%'}}/></span>
 </button>;
});
const ClipList=memo(function ClipList({items,team,onOpen}){
 return <div className="grid">{items.map(c=><ClipCard key={c.id} c={c} team={team} onOpen={onOpen}/>)}</div>;
});

export default function App(){
 const [me,setMe]=useState(null),[data,setData]=useState({clips:[],team:[]}),[view,setView]=useState(()=>readHash().view),[cur,setCur]=useState(()=>readHash().id),[msg,setMsg]=useState('');
 const back=useRef('home');
 const [tab,setTab]=useState(''),[month,setMonth]=useState(new Date()),[day,setDay]=useState(''),[camp,setCamp]=useState(''),[q,setQ]=useState(''),[revise,setRevise]=useState(false),[sure,setSure]=useState(false),[here,setHere]=useState({}),presence=useRef(null);
 const [ready,setReady]=useState(false),[err,setErr]=useState(''),[busy,setBusy]=useState(false),[saving,setSaving]=useState(0),timer=useRef(null),[part,setPart]=useState('video'),[newOpen,setNewOpen]=useState(false),toastTimer=useRef(null);
 const meRef=useRef(me),loadSeq=useRef(0),alive=useRef(true),loadBusy=useRef(false),loadQueued=useRef(false),loadRef=useRef(null);
 useEffect(()=>{meRef.current=me},[me]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;loadSeq.current++;clearTimeout(toastTimer.current)}},[]);
 // Brief confirmations clear themselves; errors stay until dismissed.
 const flash=(text,auto=0)=>{clearTimeout(toastTimer.current);setMsg(text);if(auto)toastTimer.current=setTimeout(()=>setMsg(''),auto)};
 const {clips,team,campaigns=[]}=data,tid=team.find(t=>t.id===me)?.team_id,user=me?team.find(t=>t.id===me):undefined;
 useEffect(()=>{if(!sb)return;sb.auth.getSession().then(r=>setMe(r.data.session?.user.id||''));
  const {data:a}=sb.auth.onAuthStateChange((_,s)=>setMe(s?.user.id||''));return()=>a.subscription.unsubscribe()},[]);
 useEffect(()=>{const sync=()=>{const r=readHash();setView(r.view);if(r.view==='clip'){setCur(r.id);setPart('video')}setRevise(false);setSure(false);setNewOpen(false);scrollTo(0,0)};
  addEventListener('hashchange',sync);return()=>removeEventListener('hashchange',sync)},[]);
 async function enter(code){
  if(!code)return;
  try{const {error}=await sb.rpc('join_team',{c:code});if(error)setMsg(error.message);
   if(!error||/Invite|already/.test(error.message))try{localStorage.removeItem('invite')}catch{}}
  catch(e){setMsg('Couldn’t join team: '+(e?.message||'try again.'))}
 }
 async function load(){
  if(!me)return false;
  // Coalesce overlapping triggers (Realtime + poll + save + focus) into one in-flight load plus at most one follow-up.
  if(loadBusy.current){loadQueued.current=true;return true}
  loadBusy.current=true;
  const seq=++loadSeq.current,t0=performance.now();
  try{
   let p,c,k;
   try{[p,c,k]=await Promise.all([sb.from('profiles').select('*'),sb.from('clips').select('*,comments(*),checks(*)'),sb.from('campaigns').select('*').order('name')]);}
   catch(e){p=c=k={error:{message:e?.message||'network error'}};}
   if(seq!==loadSeq.current||meRef.current!==me||!alive.current)return false;
   const bad=p.error||c.error;
   if(bad){diag('load_failed',{online:navigator.onLine,ms:Math.round(performance.now()-t0)});const why=navigator.onLine?'Couldn’t load your data: '+bad.message:'Couldn’t load your data: this device is offline.';setErr(why);setMsg(why);return false}
   setErr('');setMsg(m=>m.startsWith('Couldn’t load')?'':m);
   if(k.error)setMsg('Campaigns are not set up yet. Run campaigns.sql in Supabase.');
   const next={team:p.data||[],clips:c.data||[],campaigns:k.data||[]};setData(next);setReady(true);
   const ms=Math.round(performance.now()-t0);if(ms>3000)diag('slow_load',{ms,clips:next.clips.length});
   try{localStorage.setItem('cb:'+me,JSON.stringify(next))}catch{}
   return true;
  }finally{
   loadBusy.current=false;
   if(loadQueued.current&&alive.current){loadQueued.current=false;Promise.resolve().then(()=>loadRef.current?.())}
  }
 }
 loadRef.current=load;
 // Saves and live updates share one timer, so a change reloads the data once.
 const refresh=()=>{clearTimeout(timer.current);timer.current=setTimeout(()=>{load()},400)};
 useEffect(()=>{setReady(false);setErr('');if(!me){setData({clips:[],team:[]});return}
  let cancelled=false;
  try{const x=JSON.parse(localStorage.getItem('cb:'+me));if(x)setData(x)}catch{}
  let code=null;try{code=localStorage.getItem('invite')}catch{}
  (async()=>{await enter(code);if(!cancelled)await load()})();
  const later=()=>{if(!document.hidden)refresh()};
  const ch=sb.channel('all').on('postgres_changes',{event:'*',schema:'public'},later).subscribe(s=>s==='SUBSCRIBED'&&later());
  const poll=setInterval(later,180000),onVisible=()=>{if(!document.hidden)later()};
  addEventListener('online',later);document.addEventListener('visibilitychange',onVisible);
  return()=>{cancelled=true;sb.removeChannel(ch);clearInterval(poll);clearTimeout(timer.current);removeEventListener('online',later);document.removeEventListener('visibilitychange',onVisible)}},[me]);

 useEffect(()=>{if(!me||!tid)return;const ch=sb.channel('here:'+tid,{config:{presence:{key:me}}});presence.current=ch;
  ch.on('presence',{event:'sync'},()=>setHere({...ch.presenceState()})).subscribe(s=>s==='SUBSCRIBED'&&ch.track({clip:null}));return()=>{presence.current=null;sb.removeChannel(ch)}},[me,tid]);
 useEffect(()=>{presence.current?.track({clip:view==='clip'?cur:null})},[view,cur]);

 const owner=user?.role==='owner';
 const mine=useMemo(()=>clips.filter(c=>owner||c.editor===me),[clips,owner,me]);
 const scoped=useMemo(()=>camp?mine.filter(x=>x.campaign_id===camp):mine,[mine,camp]);
 const go=useCallback((v,{id=null,replace=false}={})=>{
  const now=readHash(),same=now.view===v&&(v!=='clip'||now.id===id),h=hashFor(v,id);
  if(!same){if(replace)history.replaceState(null,'',h);else location.hash=h}
  setView(v);if(v==='clip'&&id)setCur(id);
  setRevise(false);setSure(false);setNewOpen(false);if(v==='clip')setPart('video');
  scrollTo(0,0);
 },[]);
 const open=useCallback((id,from=view)=>{back.current=from==='clip'?'clips':from;go('clip',{id})},[view,go]);
 // Keep typing instant: the input updates immediately, the long list filters in a deferred render.
 const deferredQ=useDeferredValue(q);
 const needle=deferredQ.trim().toLowerCase();
 const found=useMemo(()=>needle?mine.filter(x=>(x.title+' '+(x.creator||'')).toLowerCase().includes(needle)):mine,[mine,needle]);
 const today=iso(new Date());
 const homeData=useMemo(()=>{
  const act=scoped.filter(x=>x.status<7),due=act.filter(x=>late(x)||x.deadline===today||x.pub===today).length;
  const rank=x=>(late(x)?0:10)+(x.priority==='High'?0:5)+(owner?[5,6,7,0,4,1,2,9]:[5,1,2,4,0,6,7,9])[x.status];
  const turn=act.filter(x=>owner?[0,3,5,6].includes(x.status):[1,2,4].includes(x.status)).sort((a,b)=>rank(a)-rank(b));
  const counts=Object.fromEntries([2,3,5,7].map(k=>[k,scoped.filter(x=>x.status===k).length]));
  const items=[...(tab===''?scoped:scoped.filter(x=>x.status===tab))].sort((a,b)=>rank(a)-rank(b));
  return {act,due,turn,counts,items};
 },[scoped,tab,owner,today]);
 const calData=useMemo(()=>({overdue:mine.filter(late),planned:mine.filter(x=>x.status<7&&!late(x)&&(x.pub||x.status>4)),published:mine.filter(x=>x.status===7),pubDates:new Set(mine.map(x=>x.pub).filter(Boolean))}),[mine,today]);
 const dayClips=useMemo(()=>day?mine.filter(x=>x.pub===day):[],[mine,day]);

 if(!sb)return <main>Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then rebuild.</main>;
 if(me===null)return <main>Loading…</main>;
 const toast=msg&&<div id="t" className={/^(Not saved|You are offline|Couldn|That didn)/.test(msg)?'err':''} role={/^(Not saved|You are offline|Couldn|That didn)/.test(msg)?'alert':'status'}><span className="grow">{msg}</span><button type="button" className="toast-x" aria-label="Dismiss message" onClick={()=>setMsg('')}>×</button></div>;
 if(!me)return <main className="gate"><h1>Clipboard</h1><p className="mut">Plan, edit and publish short clips with your team.</p><button className="pri" onClick={async()=>{try{const {error}=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin}});if(error)flash(error.message)}catch(e){flash('Could not sign in: '+(e?.message||'try again.'))}}}>Continue with Google</button><Install/>{toast}</main>;
 const signOut=async()=>{try{localStorage.removeItem('cb:'+me)}catch{}try{await sb.auth.signOut({scope:'local'})}catch(e){flash('Could not sign out: '+(e?.message||'try again.'));return}if(location.hash)history.replaceState(null,'',location.pathname+location.search);setCur(null);setView('home')};
 if(!user&&!ready)return <main className="gate">{err?<><h1>Can’t reach your workspace</h1><p role="alert">{err}</p><button className="pri" onClick={load}>Try again</button><button onClick={signOut}>Use another account</button></>:<p>Loading your workspace…</p>}</main>;
 if(!user){const setup=async(fn,args)=>{setBusy(true);setMsg('');try{const {error}=await sb.rpc(fn,args);if(error)setMsg('That didn’t work: '+error.message);else await load()}catch(e){setMsg('That didn’t work: '+(e?.message||'try again.'))}finally{setBusy(false)}};
  return <main className="gate"><h1>Set up your team</h1><p className="mut">Create a new team, or join one with an invite code.</p>
  <form className="card" onSubmit={e=>{const {name}=formData(e);setup('create_team',{team_name:name})}}><Field label="Team name" name="name" required maxLength={60} pattern=".*\S.*"/><button className="pri" disabled={busy}>Create team</button></form>
  <form className="card" onSubmit={e=>{const {code}=formData(e);setup('join_team',{c:code})}}><Field label="Invite code" name="code" required/><button disabled={busy}>Join team</button></form>
  <button onClick={signOut}>Use another account</button>{toast}</main>}
 const name=id=>team.find(t=>t.id===id)?.name||'Unassigned';

 async function run(query){
  if(!navigator.onLine){setMsg('You are offline, so this was not saved.');return false}
  setSaving(n=>n+1);
  let d,error;
  try{({data:d,error}=await query)}
  catch(e){error={message:e?.message||'network error'}}
  finally{setSaving(n=>Math.max(0,n-1))}
  const bad=error||(Array.isArray(d)&&!d.length);
  const why=!error||error.message==='CONFLICT'?'this item changed or you no longer have access. Refresh and try again.':(error.message||'network error');
  flash(bad?'Not saved: '+why:'Saved',bad?0:1400);
  refresh();return !bad;
 }
 const patch=(c,v,d)=>{for(const k of ['deadline','pub','editor'])if(d[k]==='')d[k]=null;const merge=row=>setData(s=>({...s,clips:s.clips.map(x=>x.id===c.id?{...x,...row}:x)}));
  if(navigator.onLine)merge(d);
  return run(fresh(sb.from('clips').update(d).eq('id',c.id).eq('version',v).select('*'))).then(ok=>{if(!ok)load();return ok});};
 // The saved row carries the new version number, so the next edit does not conflict.
 const fresh=q=>q.then(r=>{const row=r.data?.[0];if(row)setData(s=>({...s,clips:s.clips.map(x=>x.id===row.id?{...x,...row}:x)}));return r});
 const Av=({id})=><span className="av" title={name(id)}>{id?name(id).split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase():'?'}</span>;
 const bar=c=><><div className="row mut"><span className="grow">{S[c.status]}</span>{Math.round(c.status/7*100)}%</div><div className="bar"><i style={{width:c.status/7*100+'%'}}/></div></>;
 const editorSelect=v=><label>Editor<select name="editor" defaultValue={v||''}><option value="">Unassigned</option>{team.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>;
 const c=clips.find(x=>x.id===cur);
 const campSelect=v=>campaigns.length>0&&<label>Campaign<select name="campaign_id" defaultValue={v||''}><option value="">None</option>{campaigns.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;
 let page;
 if(view==='home'){const {act,due,turn,counts,items}=homeData;
  const selected=campaigns.find(x=>x.id===camp);
  const addClip=()=>{go('clips');setNewOpen(true)};
  page=<>
  <header className="page-head"><div className="grow"><p className="eyebrow">Hello, {user.name}</p><h1>{act.length} active clip{act.length!==1&&'s'}</h1></div>{owner&&<button type="button" className="pri" onClick={addClip}>+ New clip</button>}</header>
  {campaigns.length>0&&<label className="filter-select"><span>Campaign</span><select value={camp} onChange={e=>setCamp(e.target.value)}><option value="">All campaigns</option>{campaigns.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
  <div className={'banner'+(due?'':' ok')}>{due?due+' due today or overdue':'Nothing due today'}</div>
  {turn.length>0&&<section><div className="section-head"><h2>Your turn</h2><span className="count">{turn.length}</span></div><div className="action-list">{turn.slice(0,3).map(x=><button key={x.id} type="button" className="action-row" onClick={()=>open(x.id)}><span className="grow"><b>{x.title}</b><small>{NEXT[x.status].replace(/^\w+: /,'')}</small></span><span aria-hidden="true">›</span></button>)}</div></section>}
  <h2>All clips</h2>
  <div className="pills" role="group" aria-label="Filter clips">{[['','All'],[2,'Editing'],[3,'For review'],[5,'Approved'],[7,'Published']].map(([k,t])=><button key={t} type="button" aria-pressed={tab===k} className={tab===k?'on':''} onClick={()=>setTab(k)}>{t} {k===''?scoped.length:counts[k]}</button>)}</div>
  {items.length?<ClipList items={items} team={team} onOpen={open}/>:<p className="empty">{tab===''&&!scoped.length?'No clips yet.':tab==='7'?'Nothing published yet.':'No clips in this stage.'}</p>}
  {(selected||owner)&&<><h2>{selected?selected.name:'Campaigns'}</h2><Campaign campaigns={campaigns} value={camp} clips={scoped} owner={owner} late={late} save={d=>run(sb.from('campaigns').upsert(d).select())}/></>}
  {selected&&<Suspense fallback={null}>
   <Files key={camp+'docs'} title="Rules and requirements" folder={`${user.team_id}/campaigns/${camp}`} accept=".pdf,.txt,.md,image/*" add={owner} owner={owner} hint="Briefs, brand guides and rules the AI checks clips against." empty="No briefs or rules uploaded yet."/>
   <Files key={camp+'ref'} title="Reference videos" folder={`${user.team_id}/campaigns/${camp}/reference-videos`} accept="video/*" add={owner} owner={owner} maxFiles={2} maxMb={25} hint="Examples of the quality standard you expect. The AI compares clips against them, not just the written rules." empty="No reference videos yet."/>
  </Suspense>}</>}
 else if(view==='clips'){
  const shown=deferredQ.trim();
  const empty=shown
   ?<span>No clips match “{shown}”. <button type="button" className="link-btn inline" onClick={()=>setQ('')}>Clear search</button></span>
   :owner?'No clips yet. Use “+ New clip” to add your first one.':'No clips assigned to you yet.';
  page=<>
   <header className="page-head"><h1 className="grow">Clips</h1>{owner&&<button type="button" className="pri" aria-expanded={newOpen} aria-controls="new-clip-form" onClick={()=>setNewOpen(v=>!v)}>{newOpen?'Close':'+ New clip'}</button>}</header>
   {owner&&newOpen&&<form id="new-clip-form" className="card new-clip" onSubmit={async e=>{const d=formData(e),f=e.target;d.editor||=null;d.deadline||=null;if('campaign_id' in d)d.campaign_id||=null;if(await run(sb.from('clips').insert(d).select('id'))){f.reset();setNewOpen(false)}}}>
    <b className="form-title">New clip</b>
    <Field label="Clip title" name="title" required autoFocus/>
    <div className="form-grid"><Field label="Creator" name="creator"/><Field label="Deadline" name="deadline" type="date"/></div>
    <Field label="Source video link" name="source"/>
    <div className="form-grid">{campSelect(camp)}{editorSelect()}</div>
    <div className="row form-actions"><button type="submit" className="pri">Add clip</button><button type="button" onClick={()=>setNewOpen(false)}>Cancel</button></div>
   </form>}
   <input type="search" className="search-input" placeholder="Search by title or creator" aria-label="Search clips" value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setQ('')}}/>
   {found.length?<ClipList items={found} team={team} onOpen={open}/>:empty}
  </>;
 }
 else if(view==='clip'&&c){
  const move=(owner?[1,2,3,5,3,6,7]:{1:2,2:3,4:3})[c.status],checks=Object.fromEntries(c.checks.map(k=>[k.item,k.done]));
  const setStatus=s=>s===4?setRevise(true):patch(c,c.version,{status:s});
  const viewers=Object.entries(here).filter(([id,p])=>id!==me&&p.some(x=>x.clip===c.id)).map(([id])=>name(id));
  page=<>
   <div className="row detail-bar"><button type="button" className="back-btn" aria-label="Back" onClick={()=>go(back.current)}>‹ Back</button></div>
   <section className="card clip-head">
    <h1 className="clip-title">{c.title}</h1>
    {bar(c)}
    <p className="next-step"><span className="mut">Next step</span><b>{NEXT[c.status]}</b></p>
    {viewers.length>0&&<p className="mut">Also viewing: {viewers.join(', ')}</p>}
    <dl className="facts">
     <div><dt>Creator</dt><dd>{c.creator||'Not added'}</dd></div>
     <div><dt>Editor</dt><dd>{name(c.editor)}</dd></div>
     {[['Source video',c.source],['Final video',c.final],['Published',c.url]].map(([t,u])=><div key={t}><dt>{t}</dt><dd>{safe(u)?<a href={u} target="_blank" rel="noopener">Open</a>:u||<span className="mut">Not added</span>}</dd></div>)}
    </dl>
   </section>
   <details className="status-more"><summary>Change status manually</summary><label>Status<select value={c.status} onChange={e=>setStatus(+e.target.value)}>{S.map((s,i)=>(owner||i===c.status||(c.status>0&&c.status<5&&(i===2||i===3)))&&<option key={s} value={i}>{s}</option>)}</select></label></details>
   {revise&&<form className="card revise-form" onSubmit={async e=>{const {text}=formData(e);if(await run(sb.rpc('request_revision',{clip:c.id,note:text,v:c.version})))setRevise(false)}}><label>What needs to change?<textarea name="text" required/></label><div className="row"><button type="submit" className="pri">Send for revision</button><button type="button" onClick={()=>setRevise(false)}>Cancel</button></div></form>}
   <div className="pills tabs" role="group" aria-label="Clip sections">{[['video','Video'],['feedback','Feedback ('+c.comments.length+')'],['checks','Checklist']].map(([k,t])=><button type="button" key={k} className={part===k?'on':''} aria-pressed={part===k} onClick={()=>setPart(k)}>{t}</button>)}</div>
   <div hidden={part!=='video'}><Suspense fallback={<p>Loading…</p>}><Files key={'f'+c.id} title="Video" folder={`${c.team_id}/clips/${c.id}`} accept="video/*" add owner={owner} clip={c.id} onDone={load} onReviewed={info=>{setPart('feedback');const n=info?.checked||0;if(n)flash(`AI review added. ${n} checklist item${n===1?'':'s'} ticked automatically.`,5000)}}/></Suspense>
   <EditForm key={c.id} clip={c} owner={owner} patch={patch} editorSelect={editorSelect} campSelect={campSelect}/></div>
   <div hidden={part!=='feedback'}>
    {c.comments.length>0?<div className="comments">{[...c.comments].sort((a,b)=>a.created_at.localeCompare(b.created_at)).map(k=><CommentRow key={k.id} k={k} author={name(k.author)} canDelete={owner||k.author===me} onDelete={async id=>{if(await run(sb.from('comments').delete().eq('id',id).select('id')))setData(d=>({...d,clips:d.clips.map(x=>x.id===c.id?{...x,comments:x.comments.filter(y=>y.id!==id)}:x)}))}}/>)}</div>:<p className="empty">No feedback yet. Add a note with a timestamp.</p>}
    <form className="row comment-form" onSubmit={async e=>{const {text}=formData(e),f=e.target;if(await run(sb.from('comments').insert({clip_id:c.id,text}).select('id')))f.reset()}}><input className="grow" name="text" required placeholder="00:08 - Replace the B-roll" aria-label="Comment"/><button type="submit">Post</button></form>
   </div>
   <div hidden={part!=='checks'}><p className="mut checks-hint">When the AI reviews a video, it ticks the items it can confirm automatically. You can still change any item.</p>{Object.entries(CHECK).map(([g,items])=><section className="card checklist-group" key={g}><b>{g}</b>{items.map(t=><label className="ck" key={t}><input type="checkbox" checked={!!(checks[t]||(t==='Published URL added'&&c.url))} disabled={!owner&&(g.startsWith('Text')||t==='Final video approved'||t==='Published URL added')} onChange={e=>{const row={clip_id:c.id,item:t,done:e.target.checked};setData(d=>({...d,clips:d.clips.map(x=>x.id===c.id?{...x,checks:[...x.checks.filter(k=>k.item!==t),row]}:x)}));run(sb.from('checks').upsert(row).select()).then(ok=>ok||load())}}/>{t}</label>)}</section>)}</div>
   {owner&&<div className="danger-zone"><button type="button" className="bad" onClick={async()=>{if(!sure)return setSure(true);if(await run(sb.from('clips').delete().eq('id',c.id).select('id'))){const v=back.current;go(v==='clip'?'clips':v)}}}>{sure?'Tap again to delete':'Delete clip'}</button></div>}
   {move!==undefined&&<button type="button" className="pri act" onClick={()=>setStatus(move)}>Move to {S[move]}</button>}
  </>;
 }
 else if(view==='calendar'){
  const y=month.getFullYear(),m=month.getMonth(),now=day?new Date(day+'T00:00'):new Date();
  const changeMonth=n=>{setMonth(new Date(y,m+n,1));setDay('')};
  const {overdue,planned,published,pubDates}=calData;
  const row=x=><div className="cal-item" key={x.id}>
   <button type="button" className="cal-main" onClick={()=>open(x.id)}><span className="row clip-top"><b className="grow">{x.title}</b>{late(x)&&<span className="tag tag-bad">Overdue</span>}</span><span className="mut cal-meta">{S[x.status]} · {x.creator||'No creator'}{x.pub?' · Publishes '+x.pub:''}</span></button>
   {owner&&<label className="date-edit"><span>Publish date</span><input type="date" value={x.pub||''} onChange={e=>patch(x,x.version,{pub:e.target.value})}/></label>}
  </div>;
  const sec=(t,a)=>a.length>0&&<><h2>{t} <span className="count">{a.length}</span></h2><div className="cal-list">{a.map(row)}</div></>;
  page=<><h1 className="cal-title">{now.toLocaleDateString('en',{weekday:'long',month:'long',day:'numeric'})}</h1>
  <div className="cal-toolbar"><button type="button" className="icon-btn" aria-label="Previous month" onClick={()=>changeMonth(-1)}>‹</button><b className="grow">{month.toLocaleString('en',{month:'long',year:'numeric'})}</b><button type="button" className="icon-btn" aria-label="Next month" onClick={()=>changeMonth(1)}>›</button></div>
  <div className="cal-week" aria-hidden="true">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=><span key={d}>{d}</span>)}</div>
  <div className="cal">{[...Array(new Date(y,m,1).getDay())].map((_,i)=><span key={'b'+i}/>)}{[...Array(new Date(y,m+1,0).getDate())].map((_,i)=>{const d=iso(new Date(y,m,i+1)),has=pubDates.has(d);return <button type="button" key={d} className={d===day?'sel':''} aria-pressed={d===day} aria-label={new Date(y,m,i+1).toLocaleDateString('en',{weekday:'long',month:'long',day:'numeric'})+(has?', has clips':'')} onClick={()=>setDay(day===d?'':d)}><span>{i+1}</span>{has?<i className="dot" aria-hidden="true"/>:<span className="dot" aria-hidden="true"/>}</button>})}</div>
  {day?(dayClips.length?<><h2>Clips <span className="count">{dayClips.length}</span></h2><div className="cal-list">{dayClips.map(row)}</div></>:<p className="empty">Nothing planned for this day.</p>)
   :(overdue.length||planned.length||published.length?<>{sec('Overdue',overdue)}{sec('Planned',planned)}{sec('Published',published)}</>:<p className="empty">No clips yet. Add a clip to see it on the calendar.</p>)}</>}
 else if(view==='team')page=<>
  <h1>Team</h1>
  {team.map(t=>{const show=owner||t.id===me,a=show?mine.filter(x=>x.editor===t.id&&x.status<7):[],canLeave=owner?t.id!==me:t.id===me;return <div className="card member" key={t.id}>
   <Av id={t.id}/><div className="grow"><div className="row"><b className="grow">{t.name}</b>{canLeave&&<button type="button" className="small-btn" onClick={async()=>{if(sure!==t.id)return setSure(t.id);setSure(false);await run(sb.rpc('remove_member',{u:t.id}))}}>{sure===t.id?'Confirm':t.id===me?'Leave':'Remove'}</button>}</div><div className="mut">{t.role}{show&&` · ${a.length} active`}</div>
   {a.length>0&&<details className="member-clips"><summary>View active clips</summary><ul>{a.map(x=><li key={x.id}>{x.title} <span className="mut">· {S[x.status]}</span></li>)}</ul></details>}</div>
  </div>})}
  {owner&&<Invite/>}
  <section className="card resources"><h2>Resources</h2><div className="row"><button type="button" onClick={()=>go('play')}>Editing playbook</button><Install bare/></div><div className="resource-signout"><button type="button" className="link-btn" onClick={signOut}>Sign out</button></div></section>
 </>;
 else if(view==='play')page=<><button onClick={()=>go('home')}>Back</button><h1>Editing playbook</h1>{Object.entries(PLAY).map(([t,a])=><div className="card" key={t}><b>{t}</b><ul>{a.map(x=><li key={x}>{x}</li>)}</ul></div>)}</>;
 else page=<><div className="row detail-bar"><button type="button" className="back-btn" aria-label="Back" onClick={()=>go(back.current)}>‹ Back</button></div><p className="empty">This clip is no longer available.</p></>;
 return <Suspense fallback={<main>Loading…</main>}><main>{Object.keys(here).some(id=>id!==me)&&<div className="mut">Online now: {Object.keys(here).filter(id=>id!==me).map(name).join(', ')}</div>}{page}</main>{saving>0&&<div className="saving" role="status">Saving…</div>}{toast}<Suspense fallback={null}><Assistant data={data} mine={mine} owner={owner} S={S} CHECK={CHECK} run={run} raised={view==='clip'} openClip={open}/></Suspense><nav aria-label="Primary">{Object.entries(ICON).map(([v,d])=>{const on=view===v||(v==='clips'&&view==='clip'),t=v[0].toUpperCase()+v.slice(1);return <button key={v} type="button" aria-label={t} aria-current={on?'page':undefined} className={on?'on':''} onClick={()=>go(v)}><svg aria-hidden="true" viewBox="0 0 24 24"><path d={d}/></svg><span>{t}</span></button>})}</nav></Suspense>;
}

// Feedback row with a two-tap delete so a single tap never removes a comment.
function CommentRow({k,author,canDelete,onDelete}){
 const [sure,setSure]=useState(false);
 return <div className="comment">
  <div className="row comment-head"><span className="mut grow">{author}</span>{canDelete&&<button type="button" className="small-btn danger-ghost" aria-label={sure?'Confirm delete feedback':'Delete feedback from '+author} onClick={()=>{if(!sure)return setSure(true);setSure(false);onDelete(k.id)}}>{sure?'Confirm delete':'Delete'}</button>}</div>
  <div className="msg">{k.text}</div>
 </div>;
}

// Keeps the version the person started editing from, so a newer remote change is never overwritten.
function EditForm({clip,owner,patch,editorSelect,campSelect}){
 const [base,setBase]=useState(clip),[dirty,setDirty]=useState(false);
 useEffect(()=>{if(!dirty)setBase(clip)},[clip.version]);
 const f=(k,label,type,req)=><Field label={label} name={k} type={type} defaultValue={base[k]||''} required={req}/>;
 return <form className="card edit-form" key={base.version} onChange={()=>setDirty(true)} onSubmit={async e=>{
   const d=formData(e);for(const k in d)if(d[k]===(base[k]||''))delete d[k];if(d.campaign_id==='')d.campaign_id=null;
   if(!Object.keys(d).length)return setDirty(false);
   setDirty(!await patch(base,base.version,d));
 }}>
  {f('final','Final video link')}{owner&&base.status===7&&f('url','Published URL')}
  <details><summary>More details</summary>{owner&&<>{f('title','Title',undefined,true)}{campSelect(base.campaign_id)}{f('creator','Creator')}{f('source','Source video')}{editorSelect(base.editor)}{f('deadline','Deadline','date')}{f('pub','Publish date','date')}{f('platform','Target platform')}{f('duration','Target duration')}<label>Priority<select name="priority" defaultValue={base.priority||'Normal'}><option>Normal</option><option>High</option><option>Low</option></select></label></>}<label>Notes<textarea name="notes" defaultValue={base.notes||''}/></label></details>
  <div className="row form-actions"><button type="submit" className="pri" disabled={!dirty}>Save changes</button>{!dirty&&<span className="mut">Up to date</span>}</div></form>;
}
