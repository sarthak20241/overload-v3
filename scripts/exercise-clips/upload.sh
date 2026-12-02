#!/bin/sh
# Uploads every 400 and 720 px render and a new manifest to the R2 bucket.
# Needs: npx wrangler login (once). Run from the repo root:
#   sh scripts/exercise-clips/upload.sh
# Keeps the previous manifest in $CLIPS_HOME so revisions only bump for re-cut clips.
set -e
H="${CLIPS_HOME:-$HOME/.config/overload/exercise-videos}"
B=overload-exercise-clips
node scripts/exercise-clips/manifest.mjs "$H/renders" "$H/manifest.next.json" "$H/manifest.json"
# Each revision gets its own key (<size>/<id>/r<rev>.mp4) and old ones are kept,
# so a URL a phone or the edge already cached never changes bytes. Only clips
# whose revision is new are uploaded; the manifest goes last.
node -e '
const fs = require("fs");
const next = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const prev = fs.existsSync(process.argv[2]) ? JSON.parse(fs.readFileSync(process.argv[2], "utf8")) : { clips: {} };
for (const [id, rev] of Object.entries(next.clips)) if (prev.clips?.[id] !== rev) console.log(id + " " + rev);
' "$H/manifest.next.json" "$H/manifest.json" > "$H/upload.todo"
while read -r id rev; do
  for s in 400 720; do
    npx wrangler r2 object put "$B/$s/$id/r$rev.mp4" --file "$H/renders/$s/$id.mp4" --content-type video/mp4 --remote >/dev/null
  done
done < "$H/upload.todo"
echo "uploaded $(wc -l < "$H/upload.todo" | tr -d ' ') clips"
rm "$H/upload.todo"
npx wrangler r2 object put "$B/manifest.json" --file "$H/manifest.next.json" --content-type application/json --remote >/dev/null
mv "$H/manifest.next.json" "$H/manifest.json"
echo "manifest uploaded"
