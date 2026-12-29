// Keeps the whole app on the phone, so that it opens at once and also where the Mac's page cannot be reached.
// The two lines below are written by dev/stamp.mjs.
const VERSION = '55f877641f82';
const FILES = ["./","app-55f877641f82.css","app-55f877641f82.js","icon-180.png","icon-192.png"];

const NAME = `suishen-${VERSION}`;
const HOME = new URL('./', self.location).href;
const OURS = FILES.map((f) => new URL(f, HOME).href);
const wanted = (cache) => OURS.map((url) => new Request(url, { cache }));

self.addEventListener('install', (e) => {
  letPass(e);
  // All files or none: if one is missing, the version before stays in use.
  e.waitUntil(caches.open(NAME).then((c) => c.addAll(wanted('reload'))).then(() => caches.match(HOME, { cacheName: NAME })).then((r) => r.text()).then((t) => { if (!t.includes(VERSION)) throw new Error('an old page'); }).then(() => self.skipWaiting()));
});

/**
 * Only for the stored files is this worker asked, everything else passes by. iOS wakes it with low priority, and
 * without this rule the first word to the Mac would have to wait for that. (Rules that name a cache as the source are
 * no use here: after a cold start iOS 27 finds nothing in it and goes to the network, which is not there when away.)
 */
function letPass(e) {
  const files = OURS.map((url) => ({ requestMethod: 'GET', urlPattern: new URLPattern({ pathname: new URL(url).pathname, baseURL: HOME }) }));
  try {
    e.addRoutes([
      { condition: { or: [{ requestMode: 'navigate' }, ...files] }, source: 'fetch-event' },
      { condition: { urlPattern: new URLPattern({}) }, source: 'network' },
    ]).catch(() => {});
  } catch { /* an older system asks about everything */ }
}

let cache = null;
/** From the disk. A cache that failed to open is opened once more, because the network is no help when away. */
async function kept(url) {
  for (let i = 0; i < 2; i++) {
    const opening = cache ??= caches.open(NAME);
    try { return await (await opening).match(url); } catch { if (cache === opening) cache = null; }
  }
}
let ahead = new Map(); // what the page is going to ask for next, already on its way from the disk

self.addEventListener('fetch', (e) => {
  const { request } = e, u = new URL(request.url);
  u.search = u.hash = '';
  const url = u.href === `${HOME}index.html` ? HOME : u.href;
  if (request.method !== 'GET' || !OURS.includes(url)) return;
  const answer = ahead.get(url) ?? kept(url);
  ahead.delete(url);
  if (url === HOME) ahead = new Map(OURS.filter((f) => /\.(js|css)$/.test(f)).map((f) => [f, kept(f)]));
  e.respondWith(answer.then((hit) => hit ?? fetch(request)));
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith('suishen-') && n !== NAME) await caches.delete(n);
  await self.clients.claim();
})()));

// The page says when it is at home. A new version comes with a new sw.js; this is for files that changed without one.
self.addEventListener('message', (e) => { if (e.data === 'look') e.waitUntil(look().catch(() => { /* not at home after all */ })); });

async function look() {
  const cache = await caches.open(NAME), get = async (what) => { const r = await fetch(what, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.url); return r; };
  if (!(await (await get(self.location.href)).text()).includes(VERSION)) return;
  const changed = await Promise.all(OURS.map(async (url) => {
    const [now, kept] = await Promise.all([get(url), cache.match(url)]);
    const a = new Uint8Array(await now.arrayBuffer()), b = kept && new Uint8Array(await kept.arrayBuffer());
    if (url.endsWith('.js')) for (const [, to] of new TextDecoder().decode(a).matchAll(/\bfrom '(\.[^']+)'/g)) if (!OURS.includes(new URL(to, url).href)) throw new Error(`${to} is not on the list`);
    return !b || a.length !== b.length || a.some((v, i) => v !== b[i]);
  }));
  if (changed.includes(true)) await cache.addAll(wanted('no-cache'));
}
