import {sb} from './supabase';
import {postJson as post} from './post';
// Default token lookup uses the signed-in Supabase session.
const session=async()=>{
 const {data:s,error}=await sb.auth.getSession();
 if(error||!s?.session?.access_token)throw new Error('Sign in again.');
 return s.session.access_token;
};
// JSON POST with the caller's Supabase session, a hard timeout, and optional external cancellation.
export function postJson(url,body,opts={}){return post(url,body,{session,...opts})}
