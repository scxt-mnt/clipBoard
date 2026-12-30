import {useEffect,useState} from 'react';
// Added from here so index.html does not need to change.
const add=(tag,props)=>document.head.appendChild(Object.assign(document.createElement(tag),props));
add('link',{rel:'manifest',href:'/manifest.webmanifest'});
add('link',{rel:'apple-touch-icon',href:'/apple-touch-icon.png'});
add('meta',{name:'theme-color',content:'#0f0f10'});
add('meta',{name:'apple-mobile-web-app-capable',content:'yes'});
let saved=null;
addEventListener('beforeinstallprompt',e=>{e.preventDefault();saved=e;dispatchEvent(new Event('can-install'))});
export default function Install({bare=false}){
 const [,redraw]=useState(0),[help,setHelp]=useState(false);
 useEffect(()=>{const f=()=>redraw(x=>x+1);addEventListener('can-install',f);addEventListener('appinstalled',f);return()=>{removeEventListener('can-install',f);removeEventListener('appinstalled',f)}},[]);
 if(matchMedia('(display-mode: standalone)').matches||navigator.standalone)return null;
 const ios=/iphone|ipad|ipod/i.test(navigator.userAgent);
 const install=async()=>{if(!saved)return setHelp(!help);saved.prompt();await saved.userChoice;saved=null;redraw(x=>x+1)};
 const tip=help&&<p className="mut help">{ios?'In Safari, tap Share, then “Add to Home Screen”.':'Open your browser menu, then tap “Install app” or “Add to Home screen”.'}</p>;
 if(bare)return <><button type="button" onClick={install}>Install app</button>{tip}</>;
 return <div className="card"><button className="pri" type="button" onClick={install}>Install app</button>{tip}</div>;
}
