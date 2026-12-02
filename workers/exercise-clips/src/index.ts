/**
 * Read-only front for the exercise clip bucket.
 *   GET /manifest.json          -> { v, clips: { <exercise id>: <revision> }, info }, cached 5 min
 *   GET /400/<id>.mp4?r=<rev>   -> R2 key 400/<id>/r<rev>.mp4, Cache-Control a year
 *   GET /720/<id>.mp4?r=<rev>   -> R2 key 720/<id>/r<rev>.mp4
 * Every revision has its own key and old ones are kept (scripts/exercise-clips/
 * upload.sh), so a cached URL never changes bytes.
 *
 * Caching: only a plain GET reads or fills the edge cache. iOS's player always
 * sends Range, so its requests read R2 (head + get) every time; the app keeps
 * each clip on the phone after the first play (expo-video useCaching), so a
 * clip is fetched once per phone. Serving ranges from a cached full copy is a
 * later step if R2 reads ever cost something.
 *
 * Conditions and ranges are decided here from the object's metadata (one
 * head() first), in the order RFC 9110 section 13.2.2 gives, so the answer never
 * depends on how an R2 build treats the headers:
 *   If-Match fails / If-Unmodified-Since fails     -> 412
 *   If-None-Match matches (or, without it, If-Modified-Since not modified) -> 304
 *   one satisfiable byte range                       -> 206 (iOS's player needs this)
 *   one range starting past the end                  -> 416
 *   several ranges, or a malformed one               -> ignored: the whole file, 200
 */
export interface Env {
  CLIPS: R2Bucket;
}

const CLIP_PATH = /^(400|720)\/([A-Za-z0-9-]{1,64})\.mp4$/;

function r2Key(pathname: string, search: URLSearchParams): string | null {
  if (pathname === 'manifest.json') return pathname;
  const m = CLIP_PATH.exec(pathname);
  const rev = search.get('r');
  if (!m || !rev || !/^[1-9]\d{0,5}$/.test(rev)) return null;
  return `${m[1]}/${m[2]}/r${rev}.mp4`;
}

const bare = (tag: string) => tag.trim().replace(/^W\//, '');

/** Does a list header (If-Match / If-None-Match) name this ETag, or "*"? */
function etagListMatches(header: string, etag: string): boolean {
  const want = bare(etag);
  return header.split(',').some((t) => bare(t) === '*' || bare(t) === want);
}

/** An HTTP date header as epoch ms, or null when it does not parse. */
function httpDate(header: string | null): number | null {
  if (!header) return null;
  const t = Date.parse(header);
  return Number.isNaN(t) ? null : t;
}

type Wanted = { kind: 'none' } | { kind: 'range'; offset: number; length: number } | { kind: 'unsatisfiable' };

/**
 * Exactly one "bytes=a-b", "bytes=a-" or "bytes=-n" range against an object of
 * `size` bytes. Anything else (several ranges, other units, junk) is ignored, so
 * the whole file is served, which RFC 9110 allows.
 */
function wantedRange(header: string | null, size: number): Wanted {
  if (!header) return { kind: 'none' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return { kind: 'none' };
  if (m[1] === '') {
    // Suffix: the last n bytes; longer than the file means the whole file.
    const n = Number(m[2]);
    if (n === 0) return { kind: 'unsatisfiable' };
    const offset = Math.max(0, size - n);
    return { kind: 'range', offset, length: size - offset };
  }
  const start = Number(m[1]);
  if (start >= size) return { kind: 'unsatisfiable' };
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (end < start) return { kind: 'none' };
  return { kind: 'range', offset: start, length: end - start + 1 };
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    const url = new URL(req.url);
    const key = r2Key(url.pathname.replace(/^\/+/, ''), url.searchParams);
    if (!key) return new Response('Not found', { status: 404 });

    const isManifest = key === 'manifest.json';
    const h = req.headers;
    const conditional = ['if-match', 'if-none-match', 'if-modified-since', 'if-unmodified-since', 'range'].some((n) => h.has(n));
    const cache = caches.default;
    // Only a plain GET reads or fills the edge cache; anything conditional or
    // ranged is answered from the object's own metadata below.
    if (!conditional && req.method === 'GET') {
      const hit = await cache.match(req);
      if (hit) return hit;
    }

    const head = await env.CLIPS.head(key);
    if (!head) return new Response('Not found', { status: 404 });

    // Headers every answer about this object carries. A 304 or 412 gets only
    // these: no content-length or content-type for a body it does not have.
    const meta = new Headers({
      etag: head.httpEtag,
      'cache-control': isManifest ? 'public, max-age=300' : 'public, max-age=31536000, immutable',
      'accept-ranges': 'bytes',
      'access-control-allow-origin': '*',
    });
    const uploaded = head.uploaded.getTime();

    // RFC 9110 13.2.2, steps 1-4.
    const ifMatch = h.get('if-match');
    if (ifMatch != null && !etagListMatches(ifMatch, head.httpEtag)) {
      return new Response(null, { status: 412, headers: meta });
    }
    const ifUnmodified = ifMatch == null ? httpDate(h.get('if-unmodified-since')) : null;
    if (ifUnmodified != null && Math.floor(uploaded / 1000) > Math.floor(ifUnmodified / 1000)) {
      return new Response(null, { status: 412, headers: meta });
    }
    const ifNoneMatch = h.get('if-none-match');
    if (ifNoneMatch != null && etagListMatches(ifNoneMatch, head.httpEtag)) {
      return new Response(null, { status: 304, headers: meta });
    }
    const ifModified = ifNoneMatch == null ? httpDate(h.get('if-modified-since')) : null;
    if (ifModified != null && Math.floor(uploaded / 1000) <= Math.floor(ifModified / 1000)) {
      return new Response(null, { status: 304, headers: meta });
    }

    // Step 5: Range.
    const want = wantedRange(h.get('range'), head.size);
    if (want.kind === 'unsatisfiable') {
      meta.set('content-range', `bytes */${head.size}`);
      return new Response(null, { status: 416, headers: meta });
    }

    const headers = new Headers(meta);
    head.writeHttpMetadata(headers);
    headers.set('content-type', isManifest ? 'application/json' : 'video/mp4');

    if (want.kind === 'range') {
      headers.set('content-range', `bytes ${want.offset}-${want.offset + want.length - 1}/${head.size}`);
      headers.set('content-length', String(want.length));
      if (req.method === 'HEAD') return new Response(null, { status: 206, headers });
      const part = await env.CLIPS.get(key, { range: { offset: want.offset, length: want.length } });
      if (!part || !('body' in part)) return new Response('Not found', { status: 404 });
      return new Response(part.body, { status: 206, headers });
    }

    headers.set('content-length', String(head.size));
    if (req.method === 'HEAD') return new Response(null, { status: 200, headers });
    const whole = await env.CLIPS.get(key);
    if (!whole || !('body' in whole)) return new Response('Not found', { status: 404 });
    const res = new Response(whole.body, { status: 200, headers });
    // A request that carried a condition or a range is never stored.
    if (!conditional) ctx.waitUntil(cache.put(req, res.clone()));
    return res;
  },
};
