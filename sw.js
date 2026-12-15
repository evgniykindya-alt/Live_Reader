const CACHE='gta-live-reader-4.5.0-fourparts';
const CORE=['./piper/denis.mp3','./piper/dmitri.mp3','./piper/irina.mp3','./piper/piper_phonemize.data','./piper/piper_phonemize.js','./piper/piper_phonemize.wasm','./piper/ruslan.mp3','./piper/worker.js','./','./index.html','./paddle-worker.js','./ocr-dict.js','./ru-words.js','./inference.onnx','./ort/ort.min.js','./ort/ort-wasm-simd-threaded.mjs','./ort/ort-wasm-simd-threaded.wasm','./manifest.webmanifest','./icon.svg?v=421','./apple-touch-icon.png?v=421','./icon-192.png?v=421','./icon-512.png?v=421','./icon-maskable-512.png?v=421'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('gta-live-reader-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET')return;
 const url=new URL(event.request.url);
 if(url.origin===self.location.origin){
  event.respondWith(caches.match(event.request).then(cached=>cached||fetch(event.request).then(response=>{
   if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy));}
   return response;
  })));
 }
});
