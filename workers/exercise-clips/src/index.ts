/**
 * Read-only front for the exercise clip bucket.
 *   GET /manifest.json          -> { v, clips: { <exercise id>: <revision> } }, cached 5 min
 *   GET /400/<id>.mp4?r=<rev>   -> clip, cached a year (the revision changes the URL)
 *   GET /720/<id>.mp4?r=<rev>
 * Range requests are answered with 206: iOS's video player will not play an
 * mp4 from a server that ignores Range.
 */
export interface Env {
  CLIPS: R2Bucket;
}

const KEY = /^(manifest\.json|(400|720)\/[A-Za-z0-9-]{1,64}\.mp4)$/;

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    const url = new URL(req.url);
    const key = url.pathname.replace(/^\/+/, '');
    if (!KEY.test(key)) return new Response('Not found', { status: 404 });

    const isManifest = key === 'manifest.json';
    const ranged = req.headers.has('range');
    const cache = caches.default;
    // Only GET responses are ever cached, so only GET looks there.
    if (!ranged && req.method === 'GET') {
      const hit = await cache.match(req);
      if (hit) return hit;
    }

    // A malformed Range or If-* header can make R2 throw: serve the whole file
    // (200) rather than a 500.
    let obj: R2ObjectBody | R2Object | null;
    try {
      obj = await env.CLIPS.get(key, { range: req.headers, onlyIf: req.headers });
    } catch {
      obj = await env.CLIPS.get(key);
    }
    if (obj === null) return new Response('Not found', { status: 404 });

    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set('etag', obj.httpEtag);
    headers.set('accept-ranges', 'bytes');
    headers.set('content-type', isManifest ? 'application/json' : 'video/mp4');
    headers.set('cache-control', isManifest ? 'public, max-age=300' : 'public, max-age=31536000, immutable');
    headers.set('access-control-allow-origin', '*');

    if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers });

    if ('range' in obj && obj.range && ranged) {
      const r = obj.range as { offset?: number; length?: number; suffix?: number };
      const offset = r.suffix != null ? obj.size - r.suffix : (r.offset ?? 0);
      const length = r.suffix != null ? r.suffix : (r.length ?? obj.size - offset);
      headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
      headers.set('content-length', String(length));
      return new Response(req.method === 'HEAD' ? null : obj.body, { status: 206, headers });
    }
    headers.set('content-length', String(obj.size));
    const res = new Response(req.method === 'HEAD' ? null : obj.body, { status: 200, headers });
    if (req.method === 'GET') ctx.waitUntil(cache.put(req, res.clone()));
    return res;
  },
};
