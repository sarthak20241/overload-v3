#!/bin/sh
# Uploads new clip revisions (400 and 720 px) and a new manifest to the R2 bucket.
# Needs: npx wrangler login (once). Run from the repo root:
#   sh scripts/exercise-clips/upload.sh
#
# Revisions are worked out against the manifest that is live on R2 (and the
# local copy in $CLIPS_HOME), so a run that stopped after publishing but before
# saving the local copy cannot reuse a published revision. Each revision has its
# own key (<size>/<id>/r<rev>.mp4) and old ones are kept, so a URL a phone or the
# edge already cached never changes bytes; an upload that would overwrite an
# existing key stops the run instead. The manifest goes last.
set -e
H="${CLIPS_HOME:-$HOME/.config/overload/exercise-videos}"
B=overload-exercise-clips
PUB="$H/manifest.published.json"
rm -f "$PUB"
if ! npx wrangler r2 object get "$B/manifest.json" --file "$PUB" --remote >/dev/null 2>&1; then
  rm -f "$PUB"
  echo "no manifest on R2 yet (or it could not be read); using the local copy only"
fi
node scripts/exercise-clips/manifest.mjs "$H/renders" "$H/manifest.next.json" "$PUB" "$H/manifest.json"
BASE="$H/manifest.json"; [ -f "$PUB" ] && BASE="$PUB"
node -e '
const fs = require("fs");
const next = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const prev = fs.existsSync(process.argv[2]) ? JSON.parse(fs.readFileSync(process.argv[2], "utf8")) : { clips: {} };
for (const [id, rev] of Object.entries(next.clips)) if (prev.clips?.[id] !== rev) console.log(id + " " + rev);
' "$H/manifest.next.json" "$BASE" > "$H/upload.todo"
while read -r id rev; do
  for s in 400 720; do
    KEY="$B/$s/$id/r$rev.mp4"
    if npx wrangler r2 object get "$KEY" --file /dev/null --remote >/dev/null 2>&1; then
      echo "refusing to overwrite $KEY: that revision is already published" >&2
      exit 1
    fi
    npx wrangler r2 object put "$KEY" --file "$H/renders/$s/$id.mp4" --content-type video/mp4 --remote >/dev/null
  done
done < "$H/upload.todo"
echo "uploaded $(wc -l < "$H/upload.todo" | tr -d ' ') clips"
rm "$H/upload.todo"
npx wrangler r2 object put "$B/manifest.json" --file "$H/manifest.next.json" --content-type application/json --remote >/dev/null
mv "$H/manifest.next.json" "$H/manifest.json"
rm -f "$PUB"
echo "manifest uploaded"
