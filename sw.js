// Bump the build number (same as APP_BUILD in index.html) every time you upload a new index.html, so phones pick up the update.
const CACHE = 'varde-b249';
const NET_WAIT_MS = 3000; // 0.11.4: how long the app page waits for the network before opening the saved copy
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './icon.svg', './knots/bowline.svg', './knots/taut-line.webp', './knots/clove-hitch.svg', './knots/prusik.webp', './knots/sheet-bend.webp', './knots/timber-hitch.webp', './knots/figure-eight.svg', './knots/figure-eight-loop.webp', './knots/improved-uni-tie.svg', './knots/improved-uni.svg', './knots/palomar-tie.webp', './knots/palomar.webp', './guides/stove-board.svg', './guides/stove-board-strap.svg', './guides/firesteel.svg', './guides/pack-zones.svg', './guides/edge-repair.svg', './guides/compass-parts.svg', './guides/compass-steps.svg', './guides/sideleie.svg', './guides/ice-danger.svg', './guides/river-crossing.svg', './guides/avalanche-terrain.svg', './guides/snow-trench.svg', './guides/shadow-stick.svg', './guides/watch-south.svg', './guides/moon-line.svg', './guides/fog-pairs.svg', './guides/moon-phases.svg', './guides/pinhole-projector.svg', './guides/distress-signal.svg', './guides/ski-grip.svg', './guides/layers.svg', './guides/galaxy-above.svg', './guides/track-deer.svg', './guides/track-hare.svg', './guides/track-squirrel.svg', './guides/track-foxdog.svg', './guides/track-wolf.svg', './guides/track-lynx.svg', './guides/track-wolverine.svg', './guides/track-bear.svg', './guides/track-otter.svg', './guides/track-grouse.svg', './guides/sky-north.svg', './guides/sky-south.svg', './guides/sky-orion.svg', './guides/milkyway-hjerkinn.webp', './guides/milkyway-eso-panorama.webp', './guides/milkyway-eso-band.webp', './fonts/barlow-400.woff2', './fonts/barlow-600.woff2', './fonts/barlow-condensed-600.woff2'];

self.addEventListener('install', e => {
  // build 155 (review E1): past the browser's HTTP cache, so a new build is never filled with the old build's files
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, {cache:'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // build 142 (review R9): the address is shared by every Pages site on the account, so only Varde's own older caches go
  // (and the one from before the name), never another app's offline copy
  const mine = k => k !== CACHE && (k.indexOf('varde-') === 0 || k === 'trip-checklist-v1');
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(mine).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const SCOPE = new URL('./', self.location).pathname;
const isAppPage = u => u.origin === self.location.origin && (u.pathname === SCOPE || u.pathname === SCOPE + 'index.html');
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // The app page: try the network first (to get updates), fall back to the saved copy offline.
  // 0.11.4: on a weak connection, wait at most 3 seconds, then open the saved copy. The network answer,
  // when it comes, still updates the saved copy for next time. With no saved copy (first visit), wait for the network.
  if (req.mode === 'navigate'){
    // build 155 (review E2): only the app's own page (the scope root or index.html) is stored as the offline copy,
    // and a failed answer (404, 5xx) never wins over the saved app; with no saved app the answer is shown as it is
    const net = fetch(req, {cache:'no-cache'}).then(res => {
      if (res && res.ok && isAppPage(url)){ const copy = res.clone(); return caches.open(CACHE).then(c => c.put('./index.html', copy)).then(() => res, () => res); }
      return res;
    });
    const good = net.then(res => { if (!res || !res.ok) throw new Error('bad answer'); return res; });
    e.waitUntil(net.catch(() => {}));
    const late = new Promise(r => setTimeout(r, NET_WAIT_MS)).then(() => caches.match('./index.html')).then(hit => hit || net);
    e.respondWith(Promise.race([good, late]).catch(() => caches.match('./index.html').then(hit => hit || net)));
    return;
  }
  // Everything else (icons, pictures, fonts, all bundled with the app): use the saved copy, fetch and save it the first time.
  if (url.origin === location.origin){
    // build 155 (review E2): stored only when the answer is OK
    // build 168 (review of #105): an address with a query string is answered from the saved file without it, and is never
    // stored itself, so odd addresses (?a, ?b, …) can't fill the offline cache; the app never asks for files with one
    if (url.search){ e.respondWith(caches.match(req, {ignoreSearch:true, cacheName:CACHE}).then(hit => hit || fetch(req))); return; }
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok){ const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return res; })));
  }
});
