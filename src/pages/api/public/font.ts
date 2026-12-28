import type { APIRoute } from "astro";

export const prerender = false;

const allowedHosts = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);
const maxRedirects = 4;

function allowedFontUrl(value: string, base?: URL) {
  try {
    const url = new URL(value, base);
    return url.protocol === "https:" && allowedHosts.has(url.hostname) && (!url.port || url.port === "443") && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

async function fetchFontResource(initialUrl: URL, method: "GET" | "HEAD", requestSignal: AbortSignal) {
  let currentUrl = initialUrl;
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(8000)]);
  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    let response: Response;
    try {
      response = await fetch(currentUrl, {
        method,
        signal,
        redirect: "manual",
        headers: { accept: "text/css,font/woff2,font/woff,*/*;q=0.8" }
      });
    } catch {
      return new Response("Font source is unavailable.", { status: 502 });
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location || redirects === maxRedirects) return new Response("Font source redirect was rejected.", { status: 502 });
      const nextUrl = allowedFontUrl(location, currentUrl);
      if (!nextUrl) return new Response("Font source redirect was rejected.", { status: 502 });
      currentUrl = nextUrl;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return new Response("Font source is unavailable.", { status: 502 });
    }

    const contentLength = Number(response.headers.get("content-length") || 0);
    if (contentLength > 32 * 1024 * 1024) {
      await response.body?.cancel().catch(() => undefined);
      return new Response("Font resource is too large.", { status: 502 });
    }

    const headers = new Headers({
      "cache-control": "public, max-age=86400",
      "x-content-type-options": "nosniff"
    });
    const contentType = response.headers.get("content-type");
    if (contentType) headers.set("content-type", contentType);
    const cacheTag = response.headers.get("etag");
    if (cacheTag) headers.set("etag", cacheTag);
    return new Response(method === "HEAD" ? null : response.body, { status: 200, headers });
  }

  return new Response("Font source redirect was rejected.", { status: 502 });
}

const proxyFont: APIRoute = ({ request, url }) => {
  const value = url.searchParams.get("url") || "";
  const source = value && value.length <= 4096 ? allowedFontUrl(value) : null;
  if (!source) {
    return new Response("Only Google Fonts resources are allowed.", { status: 400 });
  }
  return fetchFontResource(source, request.method === "HEAD" ? "HEAD" : "GET", request.signal);
};

export const GET = proxyFont;
export const HEAD = proxyFont;
