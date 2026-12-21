# Making form clips with Google Flow

For exercises with no source clip. One 3-credit video gives two exercises.

1. **Chart (0 credits).** Flow, Image mode, Nano Banana, 16:9. Ask for a two-panel form chart of one
   exercise: LEFT half = start position, RIGHT half = end position, same camera, same scale, target muscles
   red. Take the muscle and the movement from the catalog row (`target_muscle`, `instructions`).
2. **Check the form by eye.** Reject a chart for a wrong grip (zoom in on the hands), a short range of
   motion, a cable or weight that changes, the working arm that switches sides, or the wrong red muscle.
   About half of the charts pass. Say the failed point again at the end of the prompt and make a new one.
3. **Frames.** Put two good charts side by side: one START frame (both start halves), one END frame.
4. **Movement (3 credits).** Flow, Video mode, Frames, Omni Flash, 360p, 3 s. Say how each figure moves.
   Download "720p Upscaled" (no extra credits).
5. **Loop.** A recipe with `"side": "L"` or `"R"` runs `pairloop.py`: it plays the half forward and back. `EVEN=1` takes out a pause half way, `DROP=a-b` takes out extra steps, `CYCLES=3` puts quick reps in one file (see the header of `pairloop.py`).
6. **Check the movement.** Look at frames from start to end. Reject a limb that changes length, and a figure
   that goes past its end pose (or cut the clip shorter with `"env": {"T1": "<last frame>"}`).

Jumps, throws, cleans, walks and alternating moves do not suit this method: they do not look right backward.

The tools for steps 1 to 3, all charts, and the list of what is done or failed are outside the repo, in
`~/.config/overload/exercise-videos/gen` (`STATUS.md` there). Google's star mark stays on the right half.

A move with no catalog row (most warm-up moves and yoga poses, and moves people type in by hand, such as Dragon Flag) has an id of its own in `recipes.json`:
`uuid5(NAMESPACE_URL, 'overload-move:<name>')`. The app finds its clip by the name.
