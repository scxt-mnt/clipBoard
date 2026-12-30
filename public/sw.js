// Network first; cached copy of the app shell when offline. Database calls are never cached here.
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
 if(e.request.method!=='GET'||(u.origin!==location.origin&&u.host!=='cdn.jsdelivr.net'))return;
 e.respondWith(fetch(e.request).then(r=>{const c=r.clone();if(r.ok)caches.open('cb1').then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request)))});
