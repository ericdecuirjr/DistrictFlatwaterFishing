const CACHE = 'district-flatwater-shell-v32';
const SHELL = ['./stream.webp','./lake.webp','./photo-measurement.mjs', './photo-measurement-ui.mjs', './', './index.html', './styles.css', './phase3.css', './phase3.js', './app.js', './photo-metadata.js', './historical-weather.js', './manifest.webmanifest', './icon.svg', './branding-logo.svg', './gps-coordinates.js', './splash.js', './map-utils.js', './icon-192.png', './icon-512.png'];
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('district-flatwater-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',event=>{const req=event.request;const url=new URL(req.url);if(req.method!=='GET'||url.origin!==self.location.origin)return;event.respondWith(fetch(req).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(req,copy));}return response;}).catch(()=>caches.match(req).then(cached=>cached||caches.match('./index.html'))));});

