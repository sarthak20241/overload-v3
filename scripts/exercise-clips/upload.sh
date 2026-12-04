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
#
# A read from R2 has three outcomes: found, a confirmed "not found", or any other
# failure (expired login, network, rate limit). Only a confirmed "not found"
# counts as absent; any other failure stops the run, so a broken read can never
# let an upload overwrite a published revision. Runs are serialized with a lock
# directory in $CLIPS_HOME (one machine: the upload is run from the owner's Mac).
set -e
H="${CLIPS_HOME:-$HOME/.config/overload/exercise-videos}"
B=overload-exercise-clips
PUB="$H/manifest.published.json"

LOCK="$H/upload.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  echo "another upload is running (remove $LOCK if it is not)" >&2
  exit 1
fi
# A signal ends the run (exit), and EXIT alone frees the lock: freeing it on
# the signal without exiting would let a second upload start beside this one.
trap 'rmdir "$LOCK" 2>/dev/null' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# r2_get <key> <file>: 0 = found (written to file), 1 = confirmed not found,
# anything else stops the run. stdin is /dev/null so wrangler never reads the
# caller's input (inside the while-read loop below that would eat the list).
r2_get() {
  out=$(npx wrangler r2 object get "$B/$1" --file "$2" --remote </dev/null 2>&1) && return 0
  if printf '%s' "$out" | grep -qiE 'does not exist|NoSuchKey|\(code: 10007\)|404 Not Found'; then
    return 1
  fi
  echo "could not read $1 from R2, stopping:" >&2
  printf '%s\n' "$out" >&2
  exit 1
}

rm -f "$PUB"
if r2_get manifest.json "$PUB"; then :; else
  rm -f "$PUB"
  echo "no manifest on R2 yet; using the local copy only"
fi
node scripts/exercise-clips/manifest.mjs "$H/renders" "$H/manifest.next.json" "$PUB" "$H/manifest.json"
BASE="$H/manifest.json"; [ -f "$PUB" ] && BASE="$PUB"
node -e '
const fs = require("fs");
const next = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const prev = fs.existsSync(process.argv[2]) ? JSON.parse(fs.readFileSync(process.argv[2], "utf8")) : { clips: {} };
for (const [id, rev] of Object.entries(next.clips)) if (prev.clips?.[id] !== rev) console.log(id + " " + rev);
' "$H/manifest.next.json" "$BASE" > "$H/upload.todo"
n=0
while read -r id rev; do
  for s in 400 720; do
    KEY="$s/$id/r$rev.mp4"
    if r2_get "$KEY" /dev/null; then
      echo "refusing to overwrite $KEY: that revision is already published" >&2
      exit 1
    fi
    npx wrangler r2 object put "$B/$KEY" --file "$H/renders/$s/$id.mp4" --content-type video/mp4 --remote </dev/null >/dev/null
  done
  n=$((n + 1))
done < "$H/upload.todo"
echo "uploaded $n clips"
rm "$H/upload.todo"
npx wrangler r2 object put "$B/manifest.json" --file "$H/manifest.next.json" --content-type application/json --remote </dev/null >/dev/null
mv "$H/manifest.next.json" "$H/manifest.json"
rm -f "$PUB"
echo "manifest uploaded"
