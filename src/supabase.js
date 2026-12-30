import {createClient} from '@supabase/supabase-js';
const {VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:key}=import.meta.env;
// Open the database connection early so the first load is quicker.
if(url)document.head.appendChild(Object.assign(document.createElement('link'),{rel:'preconnect',href:url,crossOrigin:'anonymous'}));
export const sb=url&&key?createClient(url,key):null;
