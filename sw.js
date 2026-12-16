// שומר את קבצי האפליקציה כדי שתעבוד גם בלי אינטרנט.
// כשמעדכנים קבצים, מעלים את מספר הגרסה כאן וגם את ?v= ב-index.html.
const CACHE = 'weight-tracker-v16';
const FILES = ['./', './index.html', './style.css', './icons.js', './app.js', './journal.js', './sync.js', './groups.js', './main.js', './config.js', './manifest.json', './icons/icon-192.png', './icons/icon-512.png', './fonts/heebo-hebrew.woff2', './fonts/heebo-latin.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// קודם מנסים מהרשת (כדי לקבל עדכונים), ואם אין אינטרנט - מהמטמון
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // רק קבצי האפליקציה עצמה. בקשות לענן (Supabase) לא נשמרות במטמון.
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    // no-cache: תמיד בודקים מול השרת, כדי שלא יתערבבו קבצים ישנים וחדשים
    fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })
      .then((res) => {
        if (!res.ok) return res;
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
