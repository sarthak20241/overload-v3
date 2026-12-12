#!/bin/sh
# Renders the dashboard hologram clips into assets/body-hologram: ONE clip per
# body (m-map.webp, f-map.webp; needs img2webp from "brew install webp") plus its first frame
# (m-still.jpg, f-still.jpg: not m-map.jpg, Android ignores the extension and the names would clash).
#
# A clip is a 3 x 3 grid of 340x440 cells. Cell 0 is the plain spinning body.
# Cells 1 to 8 are grey area maps (white = that area's skin), in this order:
#   body      chest   back
#   shoulders arms    core
#   glutes    legs    calves
# The app reads the maps and lights every area a session trains
# (components/workout/BodyHologram, lib/bodyHologram: HOLOGRAM_AREAS order).
#
# Run from the repo root: sh scripts/body-hologram/render-all.sh [extra render.py flags]
set -e
BLENDER=${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}
FFMPEG=${FFMPEG:-/opt/homebrew/bin/ffmpeg}
OUT=assets/body-hologram
mkdir -p "$OUT"
# BODIES=m or BODIES=f renders one body only (run both at once to halve the wait).
for body in m:GEO-body_male_realistic f:GEO-body_female_realistic; do
  case "${BODIES:-mf}" in *"${body%%:*}"*) ;; *) continue ;; esac
  tag=${body%%:*}; object=${body#*:}
  TMP=${TMPDIR:-/tmp}/body-hologram-frames-$tag
  rm -rf "$TMP"; mkdir -p "$TMP"
  render() { # render <folder> <render.py flags...>
    dir=$1; shift
    "$BLENDER" -b -P scripts/body-hologram/render.py -- "$@" --body-object "$object" \
      --out "$TMP/$dir" --frames 96 --size 340x440 >/dev/null 2>&1
    echo "rendered $tag $dir"
  }
  render body --lit none "$@"
  render a --mask chest,back,shoulders
  render b --mask arms,core,glutes
  render c --mask legs,calves,-
  GRID="[0:v]format=yuv420p[p0];\
[1:v]format=gbrp,extractplanes=r+g+b[r1][g1][b1];\
[2:v]format=gbrp,extractplanes=r+g+b[r2][g2][b2];\
[3:v]format=gbrp,extractplanes=r+g+b[r3][g3][b3];[b3]nullsink;\
[r1]format=yuv420p[p1];[g1]format=yuv420p[p2];[b1]format=yuv420p[p3];\
[r2]format=yuv420p[p4];[g2]format=yuv420p[p5];[b2]format=yuv420p[p6];\
[r3]format=yuv420p[p7];[g3]format=yuv420p[p8];\
[p0][p1][p2][p3][p4][p5][p6][p7][p8]xstack=inputs=9:layout=0_0|w0_0|w0+w1_0|0_h0|w0_h0|w0+w1_h0|0_h0+h1|w0_h0+h1|w0+w1_h0+h1[v]"
  "$FFMPEG" -y -loglevel error -framerate 24 -i "$TMP/body/%04d.png" -framerate 24 -i "$TMP/a/%04d.png" \
    -framerate 24 -i "$TMP/b/%04d.png" -framerate 24 -i "$TMP/c/%04d.png" -filter_complex "$GRID" -map "[v]" \
    "$TMP/grid-%04d.png"
  # An animated WebP, not a video: Skia reads its frames in plain memory.
  # Video frames live on the graphics card and closed the app at random.
  img2webp -loop 0 -lossy -q 60 -m 4 -d 42 "$TMP"/grid-*.png -o "$OUT/$tag-map.webp" >/dev/null
  "$FFMPEG" -y -loglevel error -i "$TMP/grid-0001.png" -frames:v 1 -q:v 4 "$OUT/$tag-still.jpg"
  echo "done $tag"
done
