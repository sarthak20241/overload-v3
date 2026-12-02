#!/bin/sh
# Uploads every 400 and 720 px render and a new manifest to the R2 bucket.
# Needs: npx wrangler login (once). Run from the repo root:
#   sh scripts/exercise-clips/upload.sh
# Keeps the previous manifest in $CLIPS_HOME so revisions only bump for re-cut clips.
set -e
H="${CLIPS_HOME:-$HOME/.config/overload/exercise-videos}"
B=overload-exercise-clips
node scripts/exercise-clips/manifest.mjs "$H/renders" "$H/manifest.next.json" "$H/manifest.json"
for s in 400 720; do
  for f in "$H/renders/$s"/*.mp4; do
    npx wrangler r2 object put "$B/$s/$(basename "$f")" --file "$f" --content-type video/mp4 --remote >/dev/null
  done
  echo "uploaded $s"
done
npx wrangler r2 object put "$B/manifest.json" --file "$H/manifest.next.json" --content-type application/json --remote >/dev/null
mv "$H/manifest.next.json" "$H/manifest.json"
echo "manifest uploaded"
