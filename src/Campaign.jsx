import {useState} from 'react';
const today=()=>new Date(Date.now()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10);
const n=(k,w='clip')=>`${k} ${w}${k===1?'':'s'}`;
function analyze(c,clips,late){
 const count=(...s)=>clips.filter(x=>s.includes(x.status)).length,done=count(7),left=Math.max((c.goal||0)-done,0),tips=[];
 const days=c.ends?Math.round((new Date(c.ends)-new Date(today()))/864e5)+1:null,over=clips.filter(late).length;
 const long=clips.filter(x=>x.status<7&&c.max_seconds&&parseInt(x.duration)>c.max_seconds).length,free=clips.filter(x=>x.status<7&&!x.editor).length;
 if(left&&days!==null&&days<=0)tips.push(`The end date has passed with ${n(left)} to go. Set a new date or lower the goal.`);
 else if(left&&days)tips.push(`Publish about ${Math.ceil(left/days*10)/10} a day to reach the goal.`);
 if(c.goal&&clips.length<c.goal)tips.push(`Add ${n(c.goal-clips.length,'more idea')}: the pipeline is short of the goal.`);
 if(over)tips.push(`Clear ${n(over,'overdue clip')} first.`);
 if(count(3))tips.push(`Review ${n(count(3))} waiting for approval.`);
 if(count(5,6))tips.push(`${n(count(5,6))} approved or scheduled: add text and publish.`);
 if(count(4))tips.push(`${n(count(4))} in revision. Check the editor has what they need.`);
 if(free)tips.push(`Assign an editor to ${n(free)}.`);
 if(long)tips.push(`Trim ${n(long)} over ${c.max_seconds} seconds.`);
 if(!clips.length)tips.unshift('Start by adding your first clip idea.');
 return {done,days,tips:tips.length?tips.slice(0,4):['Nothing needs fixing right now.']};
}
export default function Campaign({campaigns,value,onChange,clips,owner,save,late}){
 const [edit,setEdit]=useState(null),c=campaigns.find(x=>x.id===value),a=c&&analyze(c,clips,late);
 const submit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));for(const k of ['goal','max_seconds','ends'])d[k]||=null;if(edit.id)d.id=edit.id;if(await save(d))setEdit(null)};
 const f=(k,label,p)=><label>{label}<input name={k} defaultValue={edit[k]||''} {...p}/></label>;
 return <section className="card camp">
  <label>Which campaign?<select value={value} onChange={e=>{onChange(e.target.value);setEdit(null)}}><option value="">All campaigns</option>{campaigns.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
  {c&&<><div className="row"><b className="big">{a.done}{c.goal?' / '+c.goal:''}</b><span className="grow mut">published{!owner&&' (your clips)'}{c.platform&&' · '+c.platform}{a.days>0&&` · ${n(a.days,'day')} left`}</span></div>
   {c.goal&&<div className="bar"><i style={{width:Math.min(a.done/c.goal*100,100)+'%'}}/></div>}
   <h2>Suggestions</h2><ul>{a.tips.map(t=><li key={t}>{t}</li>)}</ul>{c.rules&&<p className="mut">Campaign rules: {c.rules}</p>}</>}
  {owner&&!edit&&<div className="row"><button onClick={()=>setEdit({})}>New campaign</button>{c&&<button onClick={()=>setEdit(c)}>Edit</button>}</div>}
  {edit&&<form key={edit.id||'new'} onSubmit={submit}>{f('name','Campaign name',{required:true})}{f('platform','Platform')}{f('goal','Clips to publish',{type:'number',min:1})}{f('max_seconds','Maximum seconds',{type:'number',min:1})}{f('ends','End date',{type:'date'})}{f('rules','Rules from the brief')}<div className="row"><button className="pri">Save campaign</button><button type="button" onClick={()=>setEdit(null)}>Cancel</button></div></form>}
 </section>;
}
