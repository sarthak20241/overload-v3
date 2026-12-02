/**
 * Read-only front for the exercise clip bucket.
 *   GET /manifest.json          -> { v, clips: { <exercise id>: <revision> }, info }, cached 5 min
 *   GET /400/<id>.mp4?r=<rev>   -> R2 key 400/<id>/r<rev>.mp4, cached a year
 *   GET /720/<id>.mp4?r=<rev>   -> R2 key 720/<id>/r<rev>.mp4
 * Every revision has its own key and old ones are kept (scripts/exercise-clips/
 * upload.sh), so a cached URL never changes bytes.
 * Range requests are answered with 206 (iOS's video player will not play an mp4
 * from a server that ignores Range), an unsatisfiable range with 416, a failed
 * If-Match / If-Unmodified-Since with 412, and a matching If-None-Match /
 * If-Modified-Since with 304.
 */
export interface Env {
  CLIPS: R2Bucket;
}

const CLIP_PATH = /^(400|720)\/([A-Za-z0-9-]{1,64})\.mp4$/;

/** True when an If-Match header names none of this object's ETags (and is not "*"). */
function ifMatchFails(header: string | null, etag: string): boolean {
  if (header == null) return false;
  const tags = header.split(',').map((s) => s.trim().replace(/^W\//, ''));
  return !tags.includes('*') && !tags.includes(etag);
}

/** The first byte a "bytes=N-..." Range asks for, or null for a suffix or no range. */
function rangeStart(header: string | null): number | null {
  const m = header ? /^bytes=(\d+)-/.exec(header.trim()) : null;
  return m ? Number(m[1]) : null;
}

function r2Key(pathname: string, search: URLSearchParams): string | null {
  if (pathname === 'manifest.json') return pathname;
  const m = CLIP_PATH.exec(pathname);
  const rev = search.get('r');
  if (!m || !rev || !/^[1-9]\d{0,5}$/.test(rev)) return null;
  return `${m[1]}/${m[2]}/r${rev}.mp4`;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    const url = new URL(req.url);
    const key = r2Key(url.pathname.replace(/^\/+/, ''), url.searchParams);
    if (!key) return new Response('Not found', { status: 404 });

    const isManifest = key === 'manifest.json';
    const ranged = req.headers.has('range');
    const cache = caches.default;
    // Only GET responses are ever cached, so only GET looks there. A request
    // with If-Match / If-Unmodified-Since skips the cache: the cached 200 would
    // answer it without checking the condition.
    const preconditioned = req.headers.has('if-match') || req.headers.has('if-unmodified-since');
    if (!ranged && !preconditioned && req.method === 'GET') {
      const hit = await cache.match(req);
      if (hit) {
        // A revalidation whose ETag still matches gets 304, not the whole file again.
        const inm = req.headers.get('if-none-match');
        const etag = hit.headers.get('etag');
        if (inm && etag && inm.split(',').some((v) => v.trim().replace(/^W\//, '') === etag.replace(/^W\//, ''))) {
          return new Response(null, { status: 304, headers: hit.headers });
        }
        return hit;
      }
    }

    let obj: R2ObjectBody | R2Object | null;
    try {
      obj = await env.CLIPS.get(key, { range: req.headers, onlyIf: req.headers });
    } catch (e) {
      // R2 throws (code 10039) for a range past the end of the object.
      if (ranged && String(e).includes('10039')) {
        const head = await env.CLIPS.head(key);
        if (!head) return new Response('Not found', { status: 404 });
        return new Response(null, { status: 416, headers: { 'content-range': `bytes */${head.size}` } });
      }
      // Any other malformed Range or If-* header: serve the whole file.
      obj = await env.CLIPS.get(key);
    }
    if (obj === null) return new Response('Not found', { status: 404 });

    // Checked here as well as by R2, so the answer does not depend on how a
    // given R2 build treats these headers (local R2 ignores both).
    if (ifMatchFails(req.headers.get('if-match'), obj.httpEtag)) {
      return new Response(null, { status: 412, headers: { etag: obj.httpEtag } });
    }
    const start = ranged ? rangeStart(req.headers.get('range')) : null;
    if (start != null && start >= obj.size) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${obj.size}` } });
    }

    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set('etag', obj.httpEtag);
    headers.set('accept-ranges', 'bytes');
    headers.set('content-type', isManifest ? 'application/json' : 'video/mp4');
    headers.set('cache-control', isManifest ? 'public, max-age=300' : 'public, max-age=31536000, immutable');
    headers.set('access-control-allow-origin', '*');

    if (!('body' in obj) || !obj.body) {
      // R2 drops the body when a condition fails. A failed If-Match or
      // If-Unmodified-Since is 412; a matching If-None-Match or
      // If-Modified-Since (the cache still holds this copy) is 304.
      return new Response(null, { status: preconditioned ? 412 : 304, headers });
    }

    if ('range' in obj && obj.range && ranged) {
      const r = obj.range as { offset?: number; length?: number; suffix?: number };
      // A suffix longer than the file ("bytes=-999999") means the whole file.
      const offset = r.suffix != null ? Math.max(0, obj.size - r.suffix) : (r.offset ?? 0);
      const length = r.suffix != null ? obj.size - offset : (r.length ?? obj.size - offset);
      headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
      headers.set('content-length', String(length));
      return new Response(req.method === 'HEAD' ? null : obj.body, { status: 206, headers });
    }
    headers.set('content-length', String(obj.size));
    const res = new Response(req.method === 'HEAD' ? null : obj.body, { status: 200, headers });
    if (req.method === 'GET' && !preconditioned) ctx.waitUntil(cache.put(req, res.clone()));
    return res;
  },
};
