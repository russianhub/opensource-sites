const CACHE='russian-world-v63-pangyi1';
const CORE=['./','./index.html','./agent.html','./agent.js?v=2','./mascot.js?v=1','./dashboard.html','./roadmap.html','./vocabulary.html','./practice.html','./resources.html','./igu-guide.html','./about.html','./submit.html','./status.html','./test.html','./auth.html','./account.html','./admin.html','./style.css?v=52','./assets/promo-sidebar.svg?v=1','./app.js?v=22','./i18n-dict.js?v=1','./i18n.js?v=2','./auth-config.js?v=2','./auth-client.js?v=2','./auth-pages.js?v=3','./art.js','./russian-data.js?v=9','./favicon.svg','./favicon-32.png','./favicon-180.png','./pwa-192.png','./pwa-512.png','./pwa-maskable-512.png','./assets/mascot.svg?v=1','./assets/engine-icons/baidu.svg','./assets/engine-icons/bing.svg','./assets/engine-icons/google.svg','./assets/engine-icons/yandex.svg','./assets/engine-icons/youtube.svg','./assets/pangyi/icon-128.png','./assets/pangyi/candidate-window.png','./assets/resource-icons/pangyi.png','./assets/pangyi/turtle-idle.png','./assets/pangyi/turtle-typing.png','./pangyi-feature.css?v=1','./pangyi-dl.js?v=4'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||new URL(request.url).origin!==location.origin)return;
  // latest.json 是旁译更新清单，必须每次取网络，不能吃缓存（版本会随发版更新）
  if(new URL(request.url).pathname===new URL('./latest.json',self.registration.scope).pathname){
    event.respondWith(fetch(request));
    return;
  }
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).then(response=>{const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy));return response}).catch(()=>caches.match('./index.html')));
    return;
  }
  event.respondWith(caches.match(request).then(cached=>cached||fetch(request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy))}return response})));
});
