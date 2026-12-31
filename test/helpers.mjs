// Shared helpers for the API handler regression suite (node --test).
export const clipId='11111111-1111-1111-1111-111111111111';
export const team='22222222-2222-2222-2222-222222222222';
export const camp='33333333-3333-3333-3333-333333333333';
export const userId='44444444-4444-4444-4444-444444444444';
export const videoPath=`${team}/clips/${clipId}/123-demo.mp4`;

export function setEnv(extra={}){
 Object.assign(process.env,{VITE_SUPABASE_URL:'https://supabase.example',VITE_SUPABASE_ANON_KEY:'anon',GEMINI_API_KEY:'gem'});
 // Only set optional keys that the test explicitly provides; undefined must mean "not configured".
 for(const [k,v] of Object.entries(extra))if(v===undefined)delete process.env[k];else process.env[k]=v;
}
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
export const mkToken=(sub=userId)=>`${b64({alg:'none'})}.${b64({sub})}.sig`;

export const jsonResponse=(body,{status=200,headers={}}={})=>Promise.resolve(new Response(typeof body==='string'?body:JSON.stringify(body),{status,headers:{'Content-Type':'application/json',...headers}}));
export const bytesResponse=(buf,headers={})=>Promise.resolve(new Response(buf,{status:200,headers}));

// Minimal Vercel-style req/res pair. Resolves when the handler calls json()/end()/send().
export function invoke(handler,{method='POST',token=mkToken(),body}={}){
 const headers=token?{authorization:'Bearer '+token}:{};
 return new Promise(resolve=>{
  const res={
   statusCode:200,headersSent:false,body:undefined,
   status(c){this.statusCode=c;return this},
   json(o){this.headersSent=true;this.body=o;resolve({code:this.statusCode,body:o})},
   end(){this.headersSent=true;resolve({code:this.statusCode,body:undefined})},
   send(o){this.headersSent=true;this.body=o;resolve({code:this.statusCode,body:o})},
   setHeader(){return this}
  };
  Promise.resolve(handler({method,headers,body},res)).catch(e=>resolve({code:500,body:{thrown:String(e)}}));
 });
}

// Replaces global fetch for one test; returns a restore function and the recorded call list.
export function mockFetch(impl){
 const real=globalThis.fetch,calls=[];
 globalThis.fetch=(url,opts={})=>{calls.push({url:String(url),opts,method:opts.method||'GET'});return impl(String(url),opts,calls)};
 return {calls,restore(){globalThis.fetch=real}};
}
export const okJson=(body,headers={})=>jsonResponse(body,{headers});
