#!/bin/sh
# Still pictures of the hologram body for the iPhone widgets: front and back, for
# both bodies, plus one picture for each muscle area (widget-assets.py).
#
# Run from the repo root: sh scripts/body-hologram/render-widget.sh
# Needs Blender, and a python3 with Pillow and numpy (PYTHON=... to pick one).
set -e
BLENDER=${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}
PYTHON=${PYTHON:-python3}
OUT=targets/widget/Assets.xcassets
TMP=${TMPDIR:-/tmp}/body-hologram-widget
rm -rf "$TMP"; mkdir -p "$TMP"
for body in m:GEO-body_male_realistic f:GEO-body_female_realistic; do
  tag=${body%%:*}; object=${body#*:}
  # The frame of the full turn: three quarters, with the face to the left, where the words are.
  for angle in front:80 back:44; do
    side=${angle%%:*}; frame=${angle#*:}
    shot() { # shot <part> <render.py flags...>
      part=$1; shift
      "$BLENDER" -b -P scripts/body-hologram/render.py -- "$@" --no-rings --scan 620 --scan-min 0.72 \
        --body-object "$object" --out "$TMP/raw" --still "$frame" --size 850x1100 >/dev/null 2>&1
      mv "$TMP/raw/still_$(printf %04d "$frame").png" "$TMP/$tag-$side-$part.png"
    }
    shot body --lit none
    shot a --mask chest,back,shoulders
    shot b --mask arms,core,glutes
    shot c --mask legs,calves,-
    echo "rendered $tag $side"
  done
done
"$PYTHON" scripts/body-hologram/widget-assets.py "$TMP" "$OUT"
"$PYTHON" scripts/body-hologram/guide-parts.py
du -sh "$OUT"
