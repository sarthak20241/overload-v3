// Writes the R2 manifest from the 720 px renders: { v: 1, clips: { <id>: <rev> } }.
// A clip keeps its revision while its file is unchanged and gets rev + 1 when
// re-cut (compared by sha256 against the previous manifest's hashes).
// Usage: node scripts/exercise-clips/manifest.mjs <renders dir with 400/ and 720/> <out manifest.json> [previous manifest.json]
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const [dir, out, prevPath] = process.argv.slice(2);
const prev = prevPath && existsSync(prevPath) ? JSON.parse(readFileSync(prevPath, 'utf8')) : { clips: {}, sha: {} };
const clips = {}, sha = {};
for (const f of readdirSync(`${dir}/720`).filter((f) => f.endsWith('.mp4')).sort()) {
  const id = f.slice(0, -4);
  if (!existsSync(`${dir}/400/${f}`)) throw new Error(`400 px copy missing for ${id}`);
  const h = createHash('sha256').update(readFileSync(`${dir}/720/${f}`)).update(readFileSync(`${dir}/400/${f}`)).digest('hex').slice(0, 16);
  sha[id] = h;
  clips[id] = prev.clips?.[id] ? (prev.sha?.[id] === h ? prev.clips[id] : prev.clips[id] + 1) : 1;
}
writeFileSync(out, JSON.stringify({ v: 1, clips, sha }) + '\n');
console.log('manifest clips:', Object.keys(clips).length);
