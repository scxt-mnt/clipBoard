// Shared helpers for Studio topic segmentation: validation, JSON schema and prompts.
export const MIN_SEG=4,MAX_SEG=90,MAX_OUT=8;

export const SEGMENT_SCHEMA={type:'OBJECT',properties:{
 summary:{type:'STRING'},
 segments:{type:'ARRAY',items:{type:'OBJECT',properties:{
  start:{type:'NUMBER'},end:{type:'NUMBER'},topic:{type:'STRING'},title:{type:'STRING'},hook:{type:'STRING'},caption:{type:'STRING'},
  hashtags:{type:'ARRAY',items:{type:'STRING'}},why:{type:'STRING'}
 },required:['start','end','topic','title','hook','caption','hashtags','why'],propertyOrdering:['start','end','topic','title','hook','caption','hashtags','why']}}
},required:['summary','segments'],propertyOrdering:['summary','segments']};

const text=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';

// Clamp, normalise and de-overlap model segments; drop anything unusable. Never trusts the model's bounds.
export function sanitizeSegments(data,{duration=0,max=MAX_OUT}={}){
 const lim=Number.isFinite(duration)&&duration>0?Math.min(duration,6*3600):6*3600;
 const list=Array.isArray(data?.segments)?data.segments:[];
 const out=[];
 for(const s of list){
  if(out.length>=max)break;
  let start=Number(s?.start),end=Number(s?.end);
  if(!Number.isFinite(start)||!Number.isFinite(end))continue;
  start=Math.round(Math.max(0,start)*10)/10;end=Math.round(Math.min(lim,end)*10)/10;
  if(!(end>start))continue;
  if(end-start<MIN_SEG)continue;
  if(end-start>MAX_SEG)end=Math.round((start+MAX_SEG)*10)/10;
  end=Math.round(Math.min(lim,end)*10)/10;
  const topic=text(s.topic,40),title=text(s.title,90),hook=text(s.hook,140),caption=text(s.caption,420),why=text(s.why,300);
  if(!topic||!title||!caption)continue;
  const rawTags=Array.isArray(s.hashtags)?s.hashtags:typeof s.hashtags==='string'?s.hashtags.split(/[,\s]+/):[];
  const hashtags=rawTags.map(t=>String(t).replace(/^#+/,'').replace(/[^\p{L}\p{N}_]/gu,'').slice(0,30)).filter(Boolean).slice(0,5);
  out.push({start,end,topic,title,hook,caption,hashtags,why});
 }
 out.sort((a,b)=>a.start-b.start);
 const kept=[];
 for(const s of out){const prev=kept[kept.length-1];if(prev&&s.start<prev.end-0.5)continue;kept.push(s)}
 return {summary:text(data?.summary,600),segments:kept.slice(0,max)};
}

export function analyzePrompt({title='',instruction='',duration=0}={}){
 const secs=Number.isFinite(duration)&&duration>0?Math.round(duration):0;
 return `You are a senior short-form video producer and editor. Watch the full video${title?` titled "${text(title,120).replace(/"/g,'')}"`:''} and find the strongest moments to cut into standalone short clips for TikTok, Instagram Reels and YouTube Shorts.
${secs?`The video is about ${secs} seconds long; keep every timestamp between 0 and ${secs}.`:'Determine the timestamps from the video itself.'}
Selection rules:
- Pick 3 to 8 moments (fewer if the video only has a few strong moments; never pad). Each clip must be self-contained: a hook in the first 1-2 seconds, a clear payoff, and a clean start and end at a natural sentence or topic boundary.
- Prefer: a bold or contrarian claim, a surprising insight, a concrete story with stakes, a practical tip, a myth-busting moment, or a memorable line with context. Skip intros, housekeeping, sponsor reads, rambling setups and weak endings.
- Clips must be ${MIN_SEG + 4}-75 seconds long, must not overlap, and must be listed in chronological order.
- Use the video's actual language and concrete details (numbers, names, examples). Never invent facts, quotes or claims that are not in the video.
For each segment return:
- topic: 2-4 words naming the subject (it is also used as a B-roll search keyword).
- title: specific, curiosity-driven but honest clip title, max 60 characters, no clickbait lies.
- hook: the opening line or on-screen text to lead with, max 90 characters, grounded in the actual opening.
- caption: a platform-ready caption in the speaker's voice, 1-2 concrete sentences, no generic filler such as "game-changer", "unlock your potential" or "you won't believe".
- hashtags: 3-5 lowercase hashtags without "#".
- why: one sentence on why this moment works and who it is for.
- start, end: seconds from the start of the video as numbers.
${instruction?`Additional direction from the user (follow this over the defaults above where they conflict): ${text(instruction,600)}`:''}
Return JSON only.`.trim();
}

export function refinePrompt({title='',instruction='',summary='',segments=[],duration=0}={}){
 const secs=Number.isFinite(duration)&&duration>0?Math.round(duration):0;
 return `You are a senior short-form video producer. Below is the current list of clip segments cut from the full video${title?` titled "${text(title,120).replace(/"/g,'')}"`:''}.
${secs?`The full video is about ${secs} seconds long.`:'Keep timestamps non-negative.'}
Current summary: ${text(summary,600)||'(none)'}
Current segments (JSON): ${JSON.stringify(segments).slice(0,12000)}
User instruction: ${text(instruction,600)}
Apply the instruction to the segment list. You cannot re-watch the video, so do not invent new facts, quotes, stories or moments that are not implied by the current segments; rephrase, re-rank, merge, split, retitle, re-hook, re-caption, adjust hashtags or remove weak segments as asked. Keep timestamps within 0 to ${secs||'the video length'}, non-overlapping and ${MIN_SEG}-${MAX_SEG} seconds long unless the instruction explicitly asks to change timing (still within those limits). Return the complete revised list in the same JSON shape (summary + segments) with the same fields; keep 3 to 8 of the strongest segments unless the instruction says otherwise.
Return JSON only.`.trim();
}
