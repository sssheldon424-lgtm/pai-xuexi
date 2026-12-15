/* 派学习 · Service Worker —— 首次打开后整站离线可用 */
const V = "pai-v29";

/* 页面镜像：GitHub Pages 偶发 503 时，从这里兜底取页面，避免装出一个“空心”的新版本 */
const INDEX_MIRROR = "https://aka.doubaocdn.com/s/FcmBYWSiLo";

/* 关键资源：页面 + 笔顺数据 + 字体（离线必备） */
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 同一个地址只下载一次：安装预缓存和页面自己的请求复用同一份数据，
   避免 859KB 的笔顺、340KB 的页面被下载两遍，把手机带宽和流量挤爆 */
const INFLIGHT = new Map();
function fetchShared(url, ms) {
  const key = String(url);
  const has = INFLIGHT.get(key);
  if (has) return has;
  const p = (async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => { try { ctl.abort(); } catch (_) {} }, ms || 20000);
    try {
      return await fetch(new Request(url, { cache: "reload", signal: ctl.signal }));
    } finally {
      clearTimeout(timer);
      INFLIGHT.delete(key);
    }
  })();
  INFLIGHT.set(key, p);
  return p;
}

/* 带重试地写入缓存；页面本体额外支持从 CDN 镜像兜底 */
async function cacheOne(cache, url, tries, ms, mirror) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetchShared(url, ms);
      if (r && r.ok) {
        await cache.put(url, r.clone());
        return r;
      }
    } catch (_) {}
    await sleep(i === 0 ? 300 : 800);
  }
  if (mirror) {
    try {
      const r2 = await fetchShared(mirror, 20000);
      if (r2 && r2.ok) {
        const txt = await r2.text();
        /* 只接受与当前版本一致的镜像，防止镜像站是旧页面 */
        if (txt.indexOf('PAGE_SW_VER = "' + V + '"') >= 0) {
          await cache.put(url, new Response(txt, {
            headers: { "Content-Type": "text/html; charset=utf-8" }
          }));
          return true;
        }
        if (self.console) console.warn("[sw] 镜像版本不匹配，忽略");
      }
    } catch (_) {}
  }
  return null;
}

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    const soft = [];
    let htmlOK = false;

    /* 先拿页面本体 */
    const html = await cacheOne(c, "./index.html", 3, 15000, INDEX_MIRROR);
    if (html) {
      htmlOK = true;
      try { await c.put("./", html.clone()); } catch (_) {}
    }

    /* 再并发出小文件（3 个一起下，比一个个排队快得多） */
    const rest = CORE.filter((u) => u !== "./" && u !== "./index.html");
    const light = rest.filter((u) => !/strokes\.json$/.test(u));
    const heavy = rest.filter((u) => /strokes\.json$/.test(u));
    const queue = light.slice();
    async function worker() {
      while (queue.length) {
        const u = queue.shift();
        const ok = await cacheOne(c, u, 2, 12000, null);
        if (!ok) soft.push(u);
      }
    }
    await Promise.all([worker(), worker(), worker()]);

    /* 859KB 的笔顺数据最后单独下，超时放宽（弱网需要时间），但不影响页面先能用 */
    for (const u of heavy) {
      const ok = await cacheOne(c, u, 2, 30000, null);
      if (!ok) soft.push(u);
    }

    /* 页面本体拿不到就不激活新版本：宁可继续用旧的，也不留一个打不开的壳 */
    if (!htmlOK) throw new Error("core html not cached");
    if (soft.length && self.console) console.warn("[sw] 部分资源未缓存:", soft.join(", "));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    /* 只有确认新版本缓存够用，才清掉旧缓存 */
    let hasHtml = false;
    try {
      const cur = await caches.open(V);
      hasHtml = !!(await cur.match("./index.html")) && !!(await cur.match("./"));
    } catch (_) {}
    if (hasHtml) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== V).map((k) => caches.delete(k)));
    }
    await self.clients.claim();
  })());
});

/* 网络抖动时的兜底页：自动重试，不让用户卡在“离线中” */
function retryPage() {
  return `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>派学习</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#F3F5FA;color:#2C2A27}
.box{text-align:center;padding:32px 26px;max-width:340px}
h1{font-size:19px;margin:0 0 10px}
p{font-size:15px;color:#6B6660;line-height:1.7;margin:0 0 20px}
button{font:inherit;font-size:16px;font-weight:700;padding:12px 26px;border:0;border-radius:14px;
background:#1396F6;color:#fff}
.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#1396F6;margin:0 2px;animation:b 1s infinite}
.dot:nth-child(2){animation-delay:.15s}.dot:nth-child(3){animation-delay:.3s}
@keyframes b{0%,80%,100%{opacity:.25}40%{opacity:1}}
</style>
<div class="box">
  <h1>网络有点慢，正在自动重试</h1>
  <p>再等几秒就好。如果一直不行，检查一下 Wi-Fi 或流量。</p>
  <div><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>
  <p style="margin-top:22px"><button onclick="location.replace(location.pathname.replace(/[?&]v=\\d+/,'')+'?r='+Date.now())">手动重试</button></p>
</div>
<script>
(function(){
  var n = Number(sessionStorage.getItem('pai_retry') || 0) + 1;
  sessionStorage.setItem('pai_retry', n);
  if (n <= 4) setTimeout(function(){ location.reload(); }, 1800);
})();
</script>`;
}

async function findCachedPage(req) {
  try {
    const c = await caches.open(V);
    let hit = await c.match(req, { ignoreSearch: true });
    if (!hit) hit = await c.match("./index.html", { ignoreSearch: true });
    if (!hit) hit = await c.match("./", { ignoreSearch: true });
    if (hit) return hit;
  } catch (_) {}
  try {
    const all = await caches.keys();
    for (const k of all) {
      const cc = await caches.open(k);
      const hit = (await cc.match("./index.html", { ignoreSearch: true })) ||
                  (await cc.match("./", { ignoreSearch: true }));
      if (hit) return hit;
    }
  } catch (_) {}
  return null;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 外部资源不接管
  if (url.pathname.endsWith("/sw.js")) return;      // 让页面始终能读到最新的 SW 脚本

  /* 打开/刷新页面：缓存优先（秒开），后台静默拉新版。
     页面自带版本守卫，发现 SW 版本变了会自己清缓存刷新，所以这里给旧页面也不会卡住更新 */
  if (req.mode === "navigate") {
    let releaseBg = () => {};
    const bg = new Promise((res) => { releaseBg = res; });
    e.waitUntil(bg.catch(() => {}));
    e.respondWith((async () => {
      const hit = await findCachedPage(req);
      if (hit) {
        releaseBg((async () => {
          try {
            const r = await fetchShared(req.url, 15000);
            if (r && r.ok) {
              const c = await caches.open(V);
              const cp = r.clone();
              await c.put("./index.html", cp.clone());
              await c.put("./", cp);
            }
          } catch (_) {}
        })());
        return hit;
      }

      /* 从没缓存过（全新安装后的第一次打开）：老老实实联网 */
      for (let i = 0; i < 2; i++) {
        let fresh = null;
        try {
          fresh = await Promise.race([
            fetchShared(req.url, 12000),
            new Promise((res) => setTimeout(() => res(null), 12000))
          ]);
        } catch (_) { fresh = null; }
        if (fresh && fresh.ok) {
          try {
            const c = await caches.open(V);
            const cp = fresh.clone();
            c.put("./index.html", cp.clone());
            c.put("./", cp);
          } catch (_) {}
          releaseBg();
          return fresh;
        }
        if (i === 0) await sleep(600);
      }
      releaseBg();
      return new Response(retryPage(), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
      });
    })());
    return;
  }

  /* 其余同源静态资源：缓存优先，缺失时下载（与安装预缓存共用同一次下载） */
  e.respondWith((async () => {
    const c = await caches.open(V);
    let hit = null;
    try { hit = await c.match(req, { ignoreSearch: true }); } catch (_) {}
    if (hit) return hit;
    try {
      const res = await fetchShared(req.url, 30000);
      if (res && res.status === 200 && res.type === "basic") {
        try { await c.put(req, res.clone()); } catch (_) {}
        return res;
      }
      if (res) return res;
    } catch (_) {}
    return hit || new Response("", { status: 504 });
  })());
});