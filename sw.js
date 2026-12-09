const V="erudite-v8",SHELL=["./","index.html","manifest.webmanifest","icon-180.png","icon-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)));self.skipWaiting()});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V&&x.startsWith("erudite-v")).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener("fetch",e=>{
  if(e.request.method!=="GET")return;
  const u=new URL(e.request.url);
  if(!["https:","http:"].includes(u.protocol))return;
  // Model weights are cached by the libraries themselves; skip them here.
  if(u.hostname.endsWith("huggingface.co")||u.hostname.endsWith("hf.co"))return;
  // The app page itself: always try the network first so updates arrive immediately, fall back to the saved copy offline.
  const isPage=e.request.mode==="navigate"||(u.origin===location.origin&&/\/(index\.html)?$/.test(u.pathname));
  if(isPage){
    e.respondWith(fetch(e.request,{cache:"no-store"}).then(r=>{const c=r.clone();caches.open(V).then(x=>x.put(e.request,c));return r})
      .catch(()=>caches.match(e.request).then(h=>h||caches.match("index.html"))));
    return}
  e.respondWith(caches.open(V).then(async c=>{
    const hit=await c.match(e.request);
    const net=fetch(e.request).then(r=>{if(r&&(r.ok||r.type==="opaque"))c.put(e.request,r.clone());return r}).catch(()=>hit);
    return hit||net}))});
