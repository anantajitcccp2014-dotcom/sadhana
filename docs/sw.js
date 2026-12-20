// Садхана: работа без интернета. Версия 98fdc679ea
const CACHE='sadhana-98fdc679ea';
const FILES=["./","index.html","manifest.webmanifest","fonts/manrope-cyrillic-400-normal.woff2","fonts/manrope-latin-400-normal.woff2","fonts/manrope-cyrillic-600-normal.woff2","fonts/manrope-latin-600-normal.woff2","fonts/manrope-cyrillic-700-normal.woff2","fonts/manrope-latin-700-normal.woff2","fonts/jetbrains-mono-cyrillic-500-normal.woff2","fonts/jetbrains-mono-latin-500-normal.woff2","fonts/jetbrains-mono-cyrillic-700-normal.woff2","fonts/jetbrains-mono-latin-700-normal.woff2","fonts/yeseva-one-cyrillic-400-normal.woff2","fonts/yeseva-one-latin-400-normal.woff2","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png"];
self.addEventListener('install', e=>{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())); });
self.addEventListener('activate', e=>{ e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())); });
self.addEventListener('fetch', e=>{
  if(e.request.method!=='GET') return;
  // сначала из кэша (мгновенно и без интернета); страницу при наличии сети обновляем в фоне
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{
    const net=fetch(e.request).then(r=>{ if(r && r.ok && new URL(e.request.url).origin===location.origin){ const copy=r.clone(); caches.open(CACHE).then(c=>c.put(e.request,copy)); } return r; }).catch(()=>hit);
    return hit || net;
  }));
});
