// Writes the R2 manifest from the 720 px renders:
// { v: 1, clips: { <id>: <rev> }, info: { <id>: [<catalog name>, 'w' | 'd'] }, sha }.
// info comes from recipes.json, so a clip the app build does not bundle still
// has a name to be found by and the right stage colour.
// A clip keeps its revision while its file is unchanged and gets rev + 1 when
// re-cut (compared by sha256 against the previous manifest's hashes).
// A revision never repeats for different bytes: `last` remembers the highest
// revision every id ever had, so a clip removed and later restored continues
// from there instead of starting at 1 again. Each revision is stored in R2 under
// its own key (<size>/<id>/r<rev>.mp4, see upload.sh), so an old URL keeps its bytes.
// Usage: node scripts/exercise-clips/manifest.mjs <renders dir with 400/ and 720/> <out manifest.json> [previous manifest.json ...]
// Several previous manifests may be given (upload.sh passes the one live on R2
// first, then the local copy): revisions and hashes come from the first that
// exists, and `last` is the highest revision any of them knows, so a local copy
// that fell behind the published one can never hand out a used revision.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const [dir, out, ...prevPaths] = process.argv.slice(2);
const recipes = JSON.parse(readFileSync(new URL('./recipes.json', import.meta.url), 'utf8'));
const prevs = prevPaths.filter((p) => p && existsSync(p)).map((p) => JSON.parse(readFileSync(p, 'utf8')));
const prev = prevs[0] ?? { clips: {}, sha: {} };
const last = {};
for (const m of prevs) {
  for (const src of [m.last ?? {}, m.clips ?? {}]) {
    for (const [id, rev] of Object.entries(src)) last[id] = Math.max(last[id] ?? 0, rev);
  }
}
const clips = {}, sha = {}, info = {};
for (const f of readdirSync(`${dir}/720`).filter((f) => f.endsWith('.mp4')).sort()) {
  const id = f.slice(0, -4);
  if (!existsSync(`${dir}/400/${f}`)) throw new Error(`400 px copy missing for ${id}`);
  const h = createHash('sha256').update(readFileSync(`${dir}/720/${f}`)).update(readFileSync(`${dir}/400/${f}`)).digest('hex').slice(0, 16);
  sha[id] = h;
  if (!recipes[id]?.name) throw new Error(`no recipe name for ${id}`);
  info[id] = [recipes[id].name, recipes[id].style === 'dark' ? 'd' : 'w'];
  clips[id] = prev.clips?.[id] && prev.sha?.[id] === h ? prev.clips[id] : (last[id] ?? 0) + 1;
  last[id] = Math.max(last[id] ?? 0, clips[id]);
}
writeFileSync(out, JSON.stringify({ v: 1, clips, info, sha, last }) + '\n');
console.log('manifest clips:', Object.keys(clips).length);
