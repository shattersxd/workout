// Офлайн-кэш Workout Routine. Лежит в корне рядом с index.html и регистрируется
// оттуда как 'sw.js' (blob-воркеры браузеры обычно не принимают).
//
// vendor/* - библиотеки с точной версией, не меняются: сначала кэш.
// Страница (index.html) - сначала сеть, но не дольше NETWORK_WAIT_MS: в зале
// связь бывает плохая, тогда сразу открываем сохранённую копию. После деплоя новая
// версия приходит при ближайшем открытии, когда сеть отвечает.
// Менять CACHE нужно только когда меняются файлы в vendor/.
//
// У страницы ОДНА копия - под ключом PAGE, как бы её ни открыли ("./", "index.html", адрес с параметрами).
// Раньше копия лежала под адресом запроса, а при медленной сети бралась первая подходящая без учёта
// параметров - так открывалась копия, сохранённая при установке воркера, и на телефоне проскакивал
// интерфейс многонедельной давности. Страницу берём из сети мимо HTTP-кэша (no-cache: сервер сверяет
// ETag), иначе браузер ещё 10 минут после деплоя отдавал бы старую.
// version.txt воркер не трогает: по нему страница узнаёт, что вышла новая версия (head.html).
const CACHE = "sila-v6";
// Чистим только СВОИ старые кэши: тестовая версия (beta/sw.js) живёт на том же origin
// под префиксом "sila-beta-" и не должна пострадать от обновления боевого воркера.
const CACHE_PREFIX = "sila-v";
const NETWORK_WAIT_MS = 3000;
const PAGE = "index.html";
const PRECACHE = [
  "index.html",
  "vendor/react.production.min.js",
  "vendor/react-dom.production.min.js",
  "vendor/babel.min.js"
];
// папка воркера: страница - это она сама и index.html в ней (страницы во вложенных папках, например
// beta/ под боевым воркером до установки своего, своей копией не считаются)
const DIR = self.location.pathname.replace(/[^\/]*$/, "");

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(PRECACHE.map(u => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.indexOf(CACHE_PREFIX) === 0 && k !== CACHE).map(k => caches.delete(k))))
      // копия страницы под "./" от прежних версий воркера больше не читается
      .then(() => caches.open(CACHE)).then(c => c.delete("./"))
      .then(() => self.clients.claim())
  );
});

function store(key, res) {
  if (res && res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(key, copy));
  }
  return res;
}

function fromCache(req) {
  return caches.match(req, { ignoreSearch: true }).then(r => r || caches.match(PAGE));
}

function cacheFirst(req) {
  return caches.match(req).then(r => r || fetch(req).then(res => store(req, res)));
}

// page - запрос самой страницы: читаем и пишем одну копию PAGE
function networkFirst(req, page) {
  const net = page ? new Request(req.url, { cache: "no-cache", credentials: "same-origin" }) : req;
  const key = page ? PAGE : req;
  const cached = () => (page ? caches.match(PAGE) : fromCache(req));
  return new Promise(resolve => {
    let done = false;
    const finish = res => { if (!done && res) { done = true; resolve(res); } };
    // долго нет ответа - отдаём копию из кэша, а сеть пусть догружается в фоне
    const timer = setTimeout(() => { cached().then(finish); }, NETWORK_WAIT_MS);
    fetch(net)
      .then(res => {
        clearTimeout(timer);
        // сервер ответил ошибкой (503, 404) - приложение открываем из копии, а не показываем страницу ошибки
        if (page && !res.ok) return cached().then(r => finish(r || res));
        finish(store(key, res));
      })
      .catch(() => {
        clearTimeout(timer);
        cached().then(r => { if (r) finish(r); else if (!done) { done = true; resolve(Response.error()); } });
      });
  });
}

// Уведомление "Отдых окончен" показывает воркер (restNotify в приложении): нажатие на него открывает приложение
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for (const c of list) if (c.focus) return c.focus();
      return self.clients.openWindow ? self.clients.openWindow("./") : null;
    })
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === DIR + "version.txt") return;
  if (url.pathname.indexOf("/vendor/") >= 0) { e.respondWith(cacheFirst(req)); return; }
  e.respondWith(networkFirst(req, url.pathname === DIR || url.pathname === DIR + "index.html"));
});
