/* 派学习 · Service Worker —— 首次打开后整站离线可用 */
const V = "pai-v27";

/* 页面镜像：GitHub Pages 偶发 503 时，从这里兜底取页面，避免装出一个“空心”的新版本 */
const INDEX_MIRROR = "https://aka.doubaocdn.com/s/mgPiRC7krb";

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

/* 带重试的缓存：GitHub Pages 抖动时多试几次，别一次失败就放弃 */
async function putWithRetry(cache, url, tries, mirror) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(new Request(url, { cache: "reload" }));
      if (r && r.ok) {
        await cache.put(url, r.clone());
        return true;
      }
    } catch (_) {}
    if (i === 0) await sleep(350);
    else await sleep(900);
  }
  if (mirror) {
    try {
      const r2 = await fetch(new Request(mirror, { cache: "reload" }));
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
  return false;
}

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    const soft = [];
    let htmlOK = false;
    for (const u of CORE) {
      const isHtml = u === "./" || u === "./index.html";
      const ok = await putWithRetry(c, u, isHtml ? 3 : 2, isHtml ? INDEX_MIRROR : null);
      if (isHtml && ok) htmlOK = true;
      if (!ok) soft.push(u);
    }
    /* 页面本体拿不到就不激活新版本：宁可继续用旧的，也不留一个打不开的壳 */
    if (!htmlOK) throw new Error("core html not cached");
    if (soft.length && self.console) console.warn("[sw] 部分资源未缓存:", soft.join(", "));
    self.skipWaiting();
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
    /* 语音改为整包（index.html 内一次下载，存 IndexedDB），不再逐个预热 675 个 mp3 */
  })());
});

/* 网络抖动时的兜底页：自动重试，不让用户卡在“离线中” */
function retryPage() {
  return `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>派学习</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#F3F6FA;color:#2C2A27}
.box{text-align:center;padding:32px 26px;max-width:340px}
h1{font-size:19px;margin:0 0 10px}
p{font-size:15px;color:#6B6660;line-height:1.7;margin:0 0 20px}
button{font:inherit;font-size:16px;font-weight:700;padding:12px 26px;border:0;border-radius:14px;
background:#3B82F6;color:#fff}
.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#3B82F6;margin:0 2px;animation:b 1s infinite}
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

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 外部资源不接管
  if (url.pathname.endsWith("/sw.js")) return;      // 让页面始终能读到最新的 SW 脚本

  // 打开/刷新页面：网络优先（5xx 与超时都重试一次），失败按缓存、全库缓存、重试页顺序兜底
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      const c = await caches.open(V);
      for (let i = 0; i < 2; i++) {
        let fresh = null;
        try {
          fresh = await Promise.race([
            fetch(req, { cache: "no-store" }),
            new Promise((res) => setTimeout(() => res(null), 4000))
          ]);
        } catch (_) { fresh = null; }
        if (fresh && fresh.ok) {
          try {
            const cp = fresh.clone();
            c.put("./index.html", cp.clone());
            c.put("./", cp);
          } catch (_) {}
          return fresh;
        }
        if (i === 0) await sleep(700);
      }

      let hit = await c.match(req, { ignoreSearch: true });
      if (!hit) hit = await c.match("./index.html", { ignoreSearch: true });
      if (!hit) hit = await c.match("./", { ignoreSearch: true });
      if (!hit) {
        try {
          const all = await caches.keys();
          for (const k of all) {
            const cc = await caches.open(k);
            hit = (await cc.match("./index.html", { ignoreSearch: true })) ||
                  (await cc.match("./", { ignoreSearch: true }));
            if (hit) break;
          }
        } catch (_) {}
      }
      /* 缓存里有页面：直接用（是否过期交给页面自己的版本守卫处理） */
      if (hit) return hit;

      return new Response(retryPage(), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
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
