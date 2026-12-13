# Turns the still renders from render-widget.sh into the widget pictures.
#
# One body picture per angle: white, as solid as the light is bright, so SwiftUI
# gives it any colour. One picture per muscle area: the same light, only where
# the area is. The widget puts the trained areas on top in the theme's lit colour.
#
#   python3 scripts/body-hologram/widget-assets.py <renders folder> <Assets.xcassets>
# Needs Pillow and numpy.
import json
import os
import sys

import numpy as np
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
AREAS = ["chest", "back", "shoulders", "arms", "core", "glutes", "legs", "calves"]  # lib/bodyHologram order
MASKS = [("a", "chest,back,shoulders"), ("b", "arms,core,glutes"), ("c", "legs,calves,-")]
LEVELS = 64  # alpha steps: the eye sees no bands on this glow, and the file is half the size


def smoothstep(lo, hi, x):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def save(name, alpha, scale):
    a = np.round(np.clip(alpha, 0, 1) * (LEVELS - 1)) / (LEVELS - 1)
    img = Image.merge("LA", (Image.new("L", a.shape[::-1], 255), Image.fromarray((a * 255).astype("uint8"))))
    if scale != 1:
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    folder = os.path.join(OUT, f"{name}.imageset")
    os.makedirs(folder, exist_ok=True)
    img.save(os.path.join(folder, f"{name}.png"), optimize=True)
    with open(os.path.join(folder, "Contents.json"), "w") as f:
        json.dump({
            "images": [{"filename": f"{name}.png", "idiom": "universal"}],
            "info": {"author": "xcode", "version": 1},
            "properties": {"template-rendering-intent": "template"},
        }, f, indent=2)


os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "Contents.json"), "w") as f:
    json.dump({"info": {"author": "xcode", "version": 1}}, f, indent=2)
for body in "mf":
    for angle in ("front", "back"):
        def load(part):
            return np.asarray(Image.open(os.path.join(SRC, f"{body}-{angle}-{part}.png")).convert("RGB")).astype("float32") / 255
        light = load("body").max(axis=2)
        save(f"body-{body}-{angle}", np.clip(light * 1.12, 0, 1), 1)
        for tag, names in MASKS:
            rgb = load(tag)
            for i, area in enumerate(names.split(",")):
                if area == "-":
                    continue
                on = smoothstep(0.06, 0.85, rgb[:, :, i])
                if on.max() < 0.05 or (on > 0.3).mean() < 0.002:
                    continue  # this area is not in view from this side
                save(f"body-{body}-{angle}-{area}", on * np.clip(0.10 + light * 1.30, 0, 1), 0.5)
