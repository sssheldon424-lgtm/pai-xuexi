/* 派学习 · Service Worker —— 首次打开后整站离线可用 */
const V = "pai-v26";
const CORE = [
  "./",
  "./index.html",
  "./manifest.json",
  "./audio-list.json",
  "./assets/hanzi-writer.min.js",
  "./assets/strokes.json",
  "./assets/icon-180.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
  "./assets/fonts/MiSans-Regular.woff2",
  "./assets/fonts/MiSans-Medium.woff2",
  "./assets/fonts/MiSans-Semibold.woff2",
  "./assets/fonts/MiSans-Demibold.woff2",
  "./assets/fonts/MiSans-Bold.woff2"
];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    await Promise.allSettled(CORE.map((u) => c.add(new Request(u, { cache: "reload" }))));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== V).map((k) => caches.delete(k)));
    await self.clients.claim();
    /* 语音改为整包（index.html 内一次下载，存 IndexedDB），不再逐个预热 675 个 mp3 */
  })());
});

/* 后台静默预取音频：并发 4 个，失败不重试，不阻塞任何交互 */
async function warmAudio() {
  try {
    const c = await caches.open(V);
    const res = await c.match("./audio-list.json");
    if (!res) return;
    const list = await res.json();
    const todo = [];
    for (const f of list) {
      const url = new URL("./" + f, self.registration.scope).href;
      if (!(await c.match(url))) todo.push(url);
    }
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const url = todo[i++];
        try {
          const r = await fetch(url);
          if (r && r.ok) await c.put(url, r);
        } catch (_) {}
      }
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  } catch (_) {}
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 外部资源不接管
  if (url.pathname.endsWith("/sw.js")) return;      // 让页面始终能读到最新的 SW 脚本

  // 打开/刷新页面：网络优先但最多等 4 秒，弱网也不至于一直白屏
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      const c = await caches.open(V);
      let fresh = null;
      try {
        fresh = await Promise.race([
          fetch(req),
          new Promise((res) => setTimeout(() => res(null), 4000))
        ]);
      } catch (_) { fresh = null; }
      if (fresh && fresh.ok) {
        try {
          c.put("./index.html", fresh.clone());
          c.put("./", fresh.clone());
        } catch (_) {}
        return fresh;
      }
      const hit = (await c.match("./index.html")) || (await c.match("./"));
      if (hit) return hit;
      return new Response("离线中，请先联网打开一次", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    })());
    return;
  }

  // 其余同源静态资源：缓存优先
  e.respondWith((async () => {
    const c = await caches.open(V);
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.status === 200 && res.type === "basic") c.put(req, res.clone());
      return res;
    } catch (_) {
      return hit || new Response("", { status: 504 });
    }
  })());
});