const C='dwt-12a41fa7',F=["./", "app.js", "extra.js", "icon-180.png", "icon-192.png", "icon-512.png", "index.html", "manifest.webmanifest", "styles.css", "sync.js"];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('dwt-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
/* only the app's own files are cached, never GitHub responses */
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(C).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})))});
