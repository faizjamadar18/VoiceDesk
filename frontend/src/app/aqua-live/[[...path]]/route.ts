import type { NextRequest } from "next/server";

const UPSTREAM = "https://aquavoice.com";
const CACHE_TTL = 5 * 60 * 1000;
const cache = new Map<string, { at: number; status: number; type: string; body: string | ArrayBuffer }>();

function rewrite(text: string) {
  return text
    .replaceAll("https://aquavoice.com/", "/aqua-live/")
    .replace(/(["'(`])\/(_next|fonts|icons|images|videos)\//g, "$1/aqua-live/$2/");
}

const isolation = `
<script id="vd-aqua-polyfills">
  (function () {
    try {
      var c = window.crypto;
      if (c && !c.randomUUID) {
        c.randomUUID = function () {
          var b = new Uint8Array(16);
          if (c.getRandomValues) c.getRandomValues(b);
          else for (var i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
          b[6] = (b[6] & 15) | 64;
          b[8] = (b[8] & 63) | 128;
          var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join("");
          return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
        };
      }
    } catch (e) {}
  })();
</script>
<style id="vd-aqua-isolation">
  html, body {
    background: transparent !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: hidden !important;
  }
  body > header,
  body > footer,
  .site-header,
  .hero-art,
  .hero-edge,
  .hero-a-caption,
  [id*="cookie" i],
  [class*="cookie" i] {
    display: none !important;
  }
  main > * { display: none !important; }
  main > .phone-hero-current { display: block !important; }
  .phone-hero-current > :not(.hero-wrap) { display: none !important; }
  .hero-wrap { display: block !important; margin: 0 !important; padding: 0 !important; }
  .hero-frame {
    height: 568px !important;
    background: transparent !important;
    box-shadow: none !important;
    border-radius: 0 !important;
  }
  .hero-frame > :not(.hero-stage) { display: none !important; }
  .hero-stage.hero-deck-desk { display: block !important; }
  .hero-stage.hero-deck-phone { display: none !important; }
  @keyframes vd-scene-land {
    from { transform: translateY(-6px); }
    to { transform: none; }
  }
  .scene-land {
    animation: vd-scene-land .28s cubic-bezier(.22, 1.36, .35, 1) both !important;
    opacity: 1 !important;
  }
</style>
`;

export async function GET(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const { path } = await context.params;
  const suffix = (path ?? []).join("/");
  const upstreamUrl = `${UPSTREAM}/${suffix}${request.nextUrl.search}`;
  const subdomainMode = request.headers.get("x-aqua-subdomain") === "1";
  const key = `${upstreamUrl}|${subdomainMode ? "sub" : "path"}`;

  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) {
    return new Response(cached.body, {
      status: cached.status,
      headers: {
        "content-type": cached.type,
        "cache-control": "public, max-age=300",
      },
    });
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        accept: request.headers.get("accept") ?? "*/*",
        "accept-language": request.headers.get("accept-language") ?? "en-US,en;q=0.9",
      },
      redirect: "follow",
    });
  } catch {
    return new Response("Upstream unavailable", { status: 502 });
  }

  const type = upstream.headers.get("content-type") ?? "application/octet-stream";
  const isText =
    type.includes("text/html") ||
    type.includes("text/css") ||
    type.includes("javascript") ||
    type.includes("ecmascript") ||
    type.includes("text/plain") ||
    type.includes("application/json");

  if (isText) {
    let text = await upstream.text();
    if (!subdomainMode) {
      text = rewrite(text);
    }
    if (type.includes("text/html")) {
      text = text.replace("</head>", `${isolation}</head>`);
    }
    cache.set(key, { at: Date.now(), status: upstream.status, type, body: text });
    return new Response(text, {
      status: upstream.status,
      headers: {
        "content-type": type,
        "cache-control": "public, max-age=300",
      },
    });
  }

  const body = await upstream.arrayBuffer();
  cache.set(key, { at: Date.now(), status: upstream.status, type, body });
  return new Response(body, {
    status: upstream.status,
    headers: {
      "content-type": type,
      "cache-control": "public, max-age=300",
    },
  });
}
