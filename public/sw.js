// Network first; cached copy of the app shell when offline. Database calls are never cached here.
const V='cb2',MAX=40;
self.addEventListener('install',()=>{self.skipWaiting()});
self.addEventListener('activate',e=>{
 e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==V&&/^cb\d*$/.test(k)).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
const trim=c=>c.keys().then(keys=>keys.length>MAX?Promise.all(keys.slice(0,keys.length-MAX).map(k=>c.delete(k))):undefined);
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
 if(e.request.method!=='GET'||(u.origin!==location.origin&&u.host!=='cdn.jsdelivr.net'))return;
 const net=fetch(e.request);
 e.waitUntil(net.then(r=>{
  if(!r.ok)return;
  const copy=r.clone();
  return caches.open(V).then(c=>c.put(e.request,copy).then(()=>trim(c)));
 }).catch(()=>{}));
 e.respondWith(net.catch(()=>caches.match(e.request)));
});
