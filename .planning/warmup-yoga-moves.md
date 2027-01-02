# Warm-up moves and yoga poses

The final list in the app (`lib/warmup.ts`). The how-to steps are in `lib/exerciseSteps.ts`.
Each line says what a right animation must show. Use it as the brief and as the check.

`gen-bundled.mjs` allows 880 clip files. Now 874 are used. An exercise clip takes 2 (clip and still). A warm-up
move or pose takes 1, because its still shares one picture with 15 others. Every move and pose below has its clip.

## Which session gets which moves

`SESSION_WARMUPS` in `lib/warmup.ts`: 4 to 6 moves, 3 to 6 minutes. Where two moves do the same job they take turns by day.
Legs, push, pull, upper body, core, full body, run (a running exercise by name), other cardio. Three quarters of the
exercises must agree, or it is an upper body or full body warm-up.

The bundled clip of a move or pose is 720 px: the timer shows it on the full screen. Pace of one repetition = the dose
(20 arm swings in 40 s = a 2 s clip). A move with "each side" shows one side: the timer mirrors it for the other.

All clips: one person, no kit, plain floor, full body in the frame, a clean loop (the last frame meets the first).

## Warm-up moves

| Move | Clip today | A right animation must show |
|---|---|---|
| March in Place | yes | Side or 3/4 view. One knee lifts to hip height while the other foot stays flat. The opposite arm swings. Body tall, no lean back. |
| Jumping Jacks | yes | Front view. Feet jump wide as the arms go overhead, then both come in together. Knees soft on landing. |
| Arm Circles | yes | Front or 3/4 view. Straight arms out at shoulder height. Circles start small and grow. Shoulders stay down, body still. |
| Arm Swings | yes | Front view. Straight arms open wide at chest height, then cross in front of the chest. The top arm changes each time. |
| Ankle Rocks | yes | Side view. Half kneel, front foot flat. The front knee moves forward past the toes and back. The front heel never lifts. |
| Leg Swings | yes | Side view. Hands on the hips (or one on a wall). One straight leg swings forward and back from the hip. Body tall, lower back does not arch. |
| Bodyweight Squat | yes | Side or 3/4 view. Hips go back and down to about knee height. Heels down, chest up, knees follow the toes. |
| Inchworm | yes | Side view. Fold down, walk the hands out to a high plank, then walk the feet up to the hands with small steps and stand up. Hips do not sag. |
| World's Greatest Stretch | yes | 3/4 view. Long lunge, both hands inside the front foot. The arm on the front leg's side turns up to the ceiling and the eyes follow it. Back knee off the floor. |
| Scapular Push-up | yes | Side view. High plank with straight elbows all the time. Only the shoulder blades move: chest sinks a little, then pushes away. It is not a push-up. |
| Bird Dog | yes | Side view. On hands and knees. The opposite arm and leg reach out until level with the back. Hips stay level. Then the other pair. |
| Side Lunge | yes | Front view. Feet wide. One knee bends and the hips sit back over that foot, the other leg stays straight, feet flat. |
| Kneeling Back Rotation | yes | Side view. On hands and knees. One arm opens to the ceiling and the eyes follow. Hips stay still. |
| Leg Circles | yes | Front view. Hands on the hips, one straight leg draws slow circles. Body tall. |
| Standing Knee Hug | yes | Side view. Both hands pull one knee to the chest. Body tall, standing foot flat. |
| Glute Bridge | yes | Side view. On the back, knees bent. Hips rise until shoulders, hips and knees make one line, then lower slowly. |
| Wrist Circles | yes | 3/4 view. Elbows bent, fists draw slow circles at the wrists. Arms still. |
| Chest Opener | yes | 3/4 view. Straight arms go from the front out to the sides, chest open. No lean back. |
| Overhead Reach | yes | 3/4 view. Both arms lift high, then come down slowly. Ribs stay down. |
| Side Bend | yes | Front view. One arm over the head, the body bends to the side. Hips stay still. No roll forward. |
| Torso Twist | yes | Front view. Hands on the hips, the body turns from side to side. Hips and feet stay. |
| Toe Touch | yes | Side view. Arms up, then fold from the hips to the toes with soft knees. |
| Knee Circles | yes | Front view. Hands on the hips or knees, knees together, small circles. Feet flat. |
| Hip Hinge | yes | Side view. Hands on the hips. Hips go back, back straight, soft knees. Not a squat. |
| High Knees | yes | Front view. One knee to hip height, then the other. Opposite arm. Body tall. |
| Butt Kicks | yes | Back view. One heel to the glute, then the other. Knees point down. |
| Pogo Hops | yes | Side view. Small quick hops from the ankles, knees almost straight, land on the front of the feet. |
| Shoulder Taps | yes | 3/4 view. High plank, feet wide. One hand taps the opposite shoulder, goes down once, then the other. Hips do not turn. |
| Fire Hydrant | yes | Side view. On hands and knees, one bent knee opens to the side to hip height. Hips stay level. |
| Floor Y Raise | yes | Side view. On the belly, arms in a Y, thumbs up. The arms lift, the head stays low. |

## Yoga poses

A hold is not a still picture: show the way into the pose, two slow breaths, and the way out.
The clip of a held pose is 15 s: 3.5 s in, 8 s in the pose (`HOLD` in pairloop.py), 3.5 s out. Mountain Pose and
Cat-Cow move with the breath, so they have no hold (8 s and 6 s).

| Pose | In flow 1 | Clip | A right animation must show |
|---|---|---|---|
| Cat-Cow | 1 | yes | Side view. Hands under shoulders, knees under hips. The back rounds up with the head down, then the belly drops with the chest up. Arms stay straight. |
| Thread the Needle | 2 | yes | 3/4 view. From hands and knees, one arm slides under the chest, palm up, until that shoulder and the side of the head rest on the floor. Hips stay above the knees. |
| Downward-Facing Dog | 3 | yes | Side view. Hips are the top point of an upside-down V. Back long, arms straight, head between the arms. Knees may bend, heels may stay off the floor. |
| Low Lunge | 4 | yes | Side view. Front knee above the ankle. Back knee and the top of the back foot on the floor. Hips sink forward, chest up. |
| Cobra Pose | 5 | yes | Side view. On the belly, hands under the shoulders, elbows bent and close. The chest lifts while the hips and legs stay on the floor. |
| Standing Forward Fold | 6 | yes | Side view. Fold from the hips with soft knees. Head and arms hang. The back does not need to be flat. |
| Mountain Pose | 7 | yes | Front view. Stand tall, feet under the hips. Arms rise overhead on the breath in and lower on the breath out. |
| Child's Pose | none | yes | Side view. Hips sit back on the heels, chest on the thighs, forehead on the floor, arms long in front. |
| Warrior II | none | yes | Front view. Wide stance, front knee bent above the ankle, back leg straight. Arms level, eyes over the front hand. Body upright. |
| Triangle Pose | none | yes | Front view. Both legs straight and wide. The body tips to the side over the front leg. Lower hand on the shin, top arm straight up. No roll forward. |
| Chair Pose | none | yes | Side view. Feet together, hips back and down as if to a chair, arms up beside the ears. Heels down, knees behind or over the toes. |
| Seated Twist | none | yes | 3/4 view. Seated, legs crossed. One hand on the opposite knee, the other on the floor behind. The body turns with a tall back. Both hips stay on the floor. |
| Warrior I | none | yes | Side view. Front knee bent above the ankle, back leg long, arms up, hips turned to the front. |
| Tree Pose | none | yes | Front view. One foot on the inner thigh above the knee (never on the knee). Palms meet over the head. |
| Pigeon Pose | none | yes | Side view. Front shin on the floor, back leg long behind. The chest folds down over the front leg. |
| Butterfly Pose | none | yes | Front view. Seated, soles together, knees go out to the sides. Back tall. |
| Wide-Leg Seated Fold | none | yes | Front view. Seated, legs wide, reach to one foot with a long back. |
| Knee to Chest | none | yes | Side view. On the back, both hands pull one knee in. The other leg stays long. |
| Upward-Facing Dog | none | yes | Side view. Straight arms, chest up, hips and thighs off the floor. |

The five flows (`YOGA_FLOWS`) take turns, one day each. Flow 3 is Chair, Standing Forward Fold, Warrior II,
Triangle, Seated Twist, Child's Pose. Flow 2 adds five poses. All have a clip: Supine Twist, Boat Pose
(hands hold the legs), Seated Forward Fold, Puppy Pose, Camel Pose.
Flow 4 is for the hips: Warrior I, Tree, Pigeon, Butterfly, Wide-Leg Seated Fold, Knee to Chest. Flow 5 is for the
back: Mountain, Standing Forward Fold, Downward-Facing Dog, Upward-Facing Dog, Child's, Thread the Needle, Supine Twist.
