/**
 * How-to steps for the everyday exercises whose catalog row has none.
 *
 * Most catalog rows carry their own `instructions`, but the hand-made rows (the
 * lifts people train most: squat, bench, deadlift) were added without any, so
 * the exercise drawer had a clip and no words for them. The drawer uses the
 * row's own steps first and these second, so filling a row in the database
 * later simply wins. Kept in the app: no request, and they show offline.
 *
 * Keyed by name (lower case, "-" read as a space), so a custom exercise or one
 * Drona wrote with the same name gets them too. Pure: no React Native.
 */
const STEPS: [names: string[], steps: string[]][] = [
  // Legs
  [['squat', 'back squat', 'barbell squat', 'barbell back squat', 'smith machine squats', 'smith machine squat'], [
    'Set the bar across your upper back. Feet about shoulder width, toes turned out a little.',
    'Breathe in, brace your middle, and sit down between your hips. Knees follow your toes.',
    'Go as low as you can with your heels down and your back flat.',
    'Push the floor away and stand tall. Breathe out near the top.',
  ]],
  [['goblet squat'], [
    'Hold one dumbbell or kettlebell against your chest, elbows pointing down.',
    'Sit down between your hips with your chest up and heels on the floor.',
    'Pause for a moment at the bottom, then push through the whole foot to stand.',
  ]],
  [['hack squat'], [
    'Put your back and shoulders flat on the pad, feet shoulder width on the platform.',
    'Release the handles and lower slowly until your thighs are at least level.',
    'Push through the whole foot. Stop just before your knees lock.',
  ]],
  [['bulgarian split squat', 'bulgarian squats', 'bulgarian squat'], [
    'Stand a long step in front of a bench and rest the top of your back foot on it.',
    'Lower straight down until your front thigh is about level. Keep the front heel down.',
    'Drive through the front foot to stand. Finish all reps, then change legs.',
  ]],
  [['walking lunge', 'walking lunges'], [
    'Stand tall, with a dumbbell in each hand if you use weight.',
    'Take a long step and lower until the back knee almost touches the floor.',
    'Push through the front heel and step straight into the next lunge.',
  ]],
  [['leg press'], [
    'Sit with your hips and back flat on the pad, feet shoulder width on the platform.',
    'Lower the weight until your knees are bent about 90 degrees. Keep your hips on the seat.',
    'Push through the whole foot. Stop just before your knees lock.',
  ]],
  [['leg extension'], [
    'Line your knees up with the machine\'s hinge. The pad sits just above your feet.',
    'Straighten your legs and squeeze the front of your thighs for a second.',
    'Lower slowly. Do not let the weight drop.',
  ]],
  [['leg curl'], [
    'Line your knees up with the machine\'s hinge. The pad sits just above your heels.',
    'Curl your heels toward you. Keep your hips still.',
    'Squeeze for a second, then let the weight back slowly.',
  ]],
  [['calf raise', 'calf raises', 'single leg standing calf raise'], [
    'Stand with the ball of your foot on a step and your heel hanging off. Hold something for balance.',
    'Lower the heel until you feel a stretch.',
    'Rise as high as you can, hold for a second, then lower slowly. Working one leg? Do both sides.',
  ]],
  [['seated calf raise'], [
    'Sit with the pad on your lower thighs and the balls of your feet on the plate.',
    'Let your heels sink until you feel a stretch.',
    'Push up as high as you can, hold for a second, then lower slowly.',
  ]],
  [['calf raises on leg press', 'leg press calf raise'], [
    'Put the balls of your feet on the low edge of the platform. Legs straight, knees soft.',
    'Let your toes come toward you until your calves stretch.',
    'Push through the balls of your feet, hold for a second, then go back slowly. Keep the safety stops on.',
  ]],
  [['hip thrust', 'barbell hip thrust'], [
    'Sit with your upper back against a bench and the weight across your hips. Use a pad.',
    'Feet flat, so your shins are upright at the top.',
    'Drive your hips up until your body is level from shoulders to knees. Squeeze your glutes.',
    'Keep your chin tucked and lower with control.',
  ]],
  [['glute bridge'], [
    'Lie on your back with knees bent and feet flat, close to your hips.',
    'Push through your heels and lift your hips until your body is straight from shoulders to knees.',
    'Squeeze your glutes for a second, then lower slowly.',
  ]],
  [['cable kickback'], [
    'Strap the cable to your ankle, face the machine, and hold it for balance.',
    'Push the leg straight back with your glute. Keep your lower back still.',
    'Pause, then bring the leg back slowly. Do both sides.',
  ]],
  // Hinge
  [['deadlift', 'barbell deadlift', 'conventional deadlift'], [
    'Stand with the bar over the middle of your feet. Grip it just outside your legs.',
    'Bring your shins to the bar, lift your chest, and make your back flat.',
    'Brace, then push the floor away. Keep the bar close to your legs.',
    'Stand tall without leaning back. Send your hips back first to lower it.',
  ]],
  [['romanian deadlift', 'romanian dealift', 'rdl', 'barbell romanian deadlift'], [
    'Stand tall with the bar at your thighs and your knees soft.',
    'Push your hips back and slide the bar down your legs. Keep your back flat.',
    'Stop when your hamstrings are fully stretched, often just below the knee.',
    'Drive your hips forward to stand.',
  ]],
  [['good morning'], [
    'Set a light bar across your upper back. Feet hip width, knees soft.',
    'Push your hips back and lean forward with a flat back.',
    'Stop when your hamstrings are stretched, then drive your hips forward to stand.',
  ]],
  [['hyperextension', 'back extension'], [
    'Set the pad just below your hip bones, so you can bend at the hips.',
    'Lower your upper body with a flat back.',
    'Squeeze your glutes to come up until your body is straight. Do not lean back past that.',
  ]],
  [['one arm kettlebell swings', 'one arm kettlebell swing', 'kettlebell swing', 'kettlebell swings'], [
    'Stand with the kettlebell a little in front of you and your feet wider than your hips.',
    'Push your hips back, grip the handle, and pull it back between your legs.',
    'Snap your hips forward so the bell floats to chest height. Your arm only guides it.',
    'Let it fall back between your legs and go again. Using one arm? Do both sides.',
  ]],
  // Chest
  [['bench press', 'barbell bench press', 'flat bench press'], [
    'Lie with your eyes under the bar and your feet flat. Squeeze your shoulder blades together.',
    'Grip a little wider than your shoulders and lift the bar out over your chest.',
    'Lower it to the middle of your chest, elbows tucked a little.',
    'Press up and slightly back until your arms are straight.',
  ]],
  [['close grip bench press'], [
    'Lie on the bench and grip the bar about shoulder width, no closer.',
    'Lower it to your lower chest with your elbows near your sides.',
    'Press up by straightening your elbows.',
  ]],
  [['incline bench press', 'incline barbell press', 'incline barbell bench press'], [
    'Set the bench to about 30 degrees. Squeeze your shoulder blades together, feet flat.',
    'Lower the bar to your upper chest with control.',
    'Press straight up until the bar is over your shoulders.',
  ]],
  [['incline dumbbell press', 'incline dumbbell bench press'], [
    'Set the bench to about 30 degrees and start with the dumbbells over your shoulders.',
    'Lower them to the sides of your upper chest, elbows tucked a little.',
    'Press up and slightly in. Do not bang the dumbbells together.',
  ]],
  [['chest press', 'machine chest press', 'incline chest press (machine)', 'incline chest press'], [
    'Set the seat so the handles line up with your chest.',
    'Keep your shoulder blades back on the pad and press until your arms are almost straight.',
    'Come back slowly until you feel a stretch across your chest.',
  ]],
  [['dumbbell fly', 'dumbbell flyes'], [
    'Lie on a bench with the dumbbells over your chest, palms facing each other, elbows soft.',
    'Open your arms wide until you feel a stretch. Keep the same bend in your elbows.',
    'Bring the dumbbells back together, like hugging a big tree.',
  ]],
  [['cable fly', 'cable crossover'], [
    'Stand between the cables with one foot forward and your elbows soft.',
    'Bring your hands together in front of your chest in a wide arc.',
    'Squeeze for a second, then open slowly until you feel a stretch.',
  ]],
  [['push up', 'push ups', 'pushup', 'pushups'], [
    'Hands a little wider than your shoulders, body in one straight line.',
    'Lower your chest close to the floor with your elbows angled back.',
    'Push the floor away. Do not let your hips sag.',
    'Too hard? Put your hands on a bench.',
  ]],
  [['chest dip', 'dips', 'dip'], [
    'Hold the bars with straight arms and your shoulders down.',
    'Lower until your upper arms are about level with the floor. Lean forward a little for more chest.',
    'Push back up until your arms are straight.',
  ]],
  // Back
  [['barbell row', 'bent over row', 'bent over barbell row'], [
    'Push your hips back until your chest is leaning well forward. Back flat, knees soft.',
    'Pull the bar to your lower ribs and squeeze your shoulder blades together.',
    'Lower it until your arms are straight. Keep your body still.',
  ]],
  [['dumbbell row', 'one arm dumbbell row', 'single arm dumbbell row'], [
    'Put one hand and knee on a bench, back flat, dumbbell in the other hand.',
    'Pull your elbow toward your hip.',
    'Lower slowly until your arm is straight. Do both sides.',
  ]],
  [['t bar row'], [
    'Stand over the bar or lie on the pad, with a flat back.',
    'Pull the handle to your chest and squeeze your shoulder blades together.',
    'Lower slowly until your arms are straight.',
  ]],
  [['seated cable row', 'cable row', 'seated row', 'seated rowing'], [
    'Sit tall with your feet on the plate and your knees soft.',
    'Pull the handle to your belly. Keep your elbows close and your chest up.',
    'Let your arms go straight again slowly. Do not rock back and forth.',
  ]],
  [['lat pulldown', 'lat pull down'], [
    'Set the pad snug on your thighs and grip the bar wider than your shoulders.',
    'Lean back a little and pull the bar to your upper chest. Lead with your elbows.',
    'Let the bar rise slowly until your arms are straight.',
  ]],
  [['pull up', 'pull ups', 'pullup', 'pullups'], [
    'Hang from the bar with straight arms, hands wider than your shoulders.',
    'Pull your elbows down until your chin is over the bar.',
    'Lower all the way with control. Do not swing.',
    'Too hard? Use a band or the assisted machine.',
  ]],
  [['lat pullover', 'cable pullover', 'straight arm pulldown'], [
    'Stand facing a high cable and hold the bar with your elbows soft.',
    'Push your hips back a little and sweep the bar down to your thighs. Keep your arms long.',
    'Let it rise slowly until you feel a stretch down your sides.',
  ]],
  [['face pull', 'face pulls'], [
    'Set a rope at about face height and step back until it is tight.',
    'Pull the rope toward your face. Elbows high, hands moving apart.',
    'Squeeze the back of your shoulders, then let it back slowly.',
  ]],
  // Shoulders
  [['overhead press', 'barbell overhead press', 'standing overhead press', 'military press'], [
    'Hold the bar at your shoulders, hands just wider than them. Squeeze your glutes and your middle.',
    'Press straight up. Move your head back a little to let the bar pass.',
    'Finish with the bar over your head and your arms straight.',
    'Lower it to your shoulders with control.',
  ]],
  [['push press'], [
    'Hold the bar at the front of your shoulders with your feet hip width.',
    'Dip a little by bending your knees.',
    'Drive up hard with your legs and press the bar overhead in one move.',
    'Lower it to your shoulders and reset.',
  ]],
  [['dumbbell shoulder press', 'seated dumbbell shoulder press', 'machine shoulder press', 'seated shoulder press (machine)', 'seated shoulder press'], [
    'Sit with your back on the pad and your hands at shoulder height.',
    'Press up until your arms are almost straight. Keep your ribs down.',
    'Lower slowly until your hands are beside your shoulders again.',
  ]],
  [['arnold press'], [
    'Start with the dumbbells in front of your shoulders, palms facing you.',
    'Open your elbows out and turn your palms forward as you press up.',
    'Lower the same way and finish with your palms facing you.',
  ]],
  [['lateral raise', 'dumbbell lateral raise', 'side lateral raise'], [
    'Stand tall with a dumbbell in each hand, elbows soft.',
    'Lift your arms out to the sides until they are about shoulder height.',
    'Lower slowly. If you have to swing, go lighter.',
  ]],
  [['cable lateral raise'], [
    'Stand side on to a low cable and hold the handle with the far hand.',
    'Lift your arm out to the side until it is about shoulder height.',
    'Lower slowly. Do both sides.',
  ]],
  [['front raise', 'dumbbell front raise'], [
    'Stand tall with the weight in front of your thighs.',
    'Lift it straight in front of you to shoulder height, elbows soft.',
    'Lower slowly. Do not lean back.',
  ]],
  [['rear delt fly', 'reverse fly', 'rear delt raise'], [
    'Push your hips back and lean forward with a flat back, arms hanging.',
    'Open your arms out to the sides, leading with your elbows.',
    'Squeeze the back of your shoulders, then lower slowly.',
  ]],
  // Arms
  [['barbell curl', 'bicep curl', 'biceps curl', 'dumbbell curl', 'dumbbell bicep curl'], [
    'Stand tall with your palms facing forward and your elbows at your sides.',
    'Curl the weight up without moving your elbows forward.',
    'Squeeze at the top, then lower slowly until your arms are straight.',
  ]],
  [['bicep curl (cable)', 'cable curl', 'cable bicep curl'], [
    'Stand facing a low cable with your elbows at your sides.',
    'Curl the handle up without moving your elbows.',
    'Squeeze at the top, then lower slowly until your arms are straight.',
  ]],
  [['hammer curl', 'hammer curls'], [
    'Hold the dumbbells with your palms facing each other, elbows at your sides.',
    'Curl up and keep your palms facing in.',
    'Lower slowly until your arms are straight.',
  ]],
  [['preacher curl'], [
    'Rest the backs of your upper arms flat on the pad.',
    'Curl the weight up until your forearms are almost upright.',
    'Lower slowly until your arms are nearly straight. Do not let the weight drop.',
  ]],
  [['seated incline curl (dumbbell)', 'incline dumbbell curl', 'seated incline curl'], [
    'Lie back on a bench set to about 60 degrees and let your arms hang straight down.',
    'Curl the dumbbells up and keep your upper arms still.',
    'Lower all the way until you feel a stretch.',
  ]],
  [['tricep pushdown', 'triceps pushdown', 'cable tricep pushdown'], [
    'Stand close to a high cable with your elbows at your sides.',
    'Push the handle down until your arms are straight.',
    'Let it rise slowly. Your elbows stay where they are.',
  ]],
  [['overhead tricep extension', 'overhead triceps extension', 'tricep extension', 'triceps extension'], [
    'Hold the weight over your head with straight arms, elbows pointing forward.',
    'Bend your elbows and lower the weight behind your head until you feel a stretch.',
    'Straighten your arms. Keep your upper arms still and your ribs down.',
  ]],
  [['skull crusher', 'skull crushers', 'skullcrusher', 'lying tricep extension'], [
    'Lie on a bench with the weight over your shoulders, arms straight.',
    'Bend only your elbows and lower the weight to just behind your head.',
    'Straighten your arms. Keep your elbows pointing up.',
  ]],
  // Core
  // The row was "As Crunches" until 2026-12-31. It is the machine one.
  [['abs crunches (machine)', 'ab crunch machine'], [
    'Sit in the machine with your back against the pad and hold the handles.',
    'Curl your chest down toward your hips with your abs, not your arms.',
    'Squeeze for a second, then come back up slowly.',
  ]],
  [['ab crunch', 'abs crunches', 'as crunches', 'crunch', 'crunches'], [
    'Lie on your back with your knees bent and your feet flat.',
    'Curl your shoulders off the floor, ribs toward your hips. Do not pull your neck.',
    'Hold for a second, then lower slowly.',
  ]],
  [['cable crunch'], [
    'Kneel under a high cable and hold the rope beside your head.',
    'Curl down, ribs toward your hips. Your hips stay still.',
    'Squeeze, then come up slowly.',
  ]],
  [['hanging leg raise', 'hanging leg raises', 'hanging raises'], [
    'Hang from a bar with straight arms and your shoulders down.',
    'Lift your legs and tip your hips up at the top. Bend your knees to make it easier.',
    'Lower slowly so you do not swing.',
  ]],
  [['plank'], [
    'Put your elbows under your shoulders and your body in one straight line.',
    'Squeeze your glutes and your middle. Look at the floor.',
    'Keep breathing. Stop when your hips start to sag.',
  ]],
  [['side bridge', 'side plank'], [
    'Lie on your side with your elbow under your shoulder and your feet stacked.',
    'Lift your hips until your body is one straight line.',
    'Hold and keep breathing. Do both sides.',
  ]],
  [['side jackknife'], [
    'Lie on your side with your legs stacked and your top hand behind your head.',
    'Lift your top leg and bring your top elbow toward it.',
    'Squeeze your side, then lower slowly. Do both sides.',
  ]],
  [['russian twist', 'russian twists'], [
    'Sit with your knees bent and lean back until your middle has to work.',
    'Turn your chest to one side, then to the other. Your whole upper body turns, not only your arms.',
    'Go slowly. Lift your feet or hold a weight to make it harder.',
  ]],
  [['mountain climber', 'mountain climbers'], [
    'Start in a push-up position with your hands under your shoulders.',
    'Drive one knee toward your chest, then switch legs quickly.',
    'Keep your hips level and keep breathing.',
  ]],
  [['iron cross'], [
    'Stand with light dumbbells and your arms straight out to the sides.',
    'Keep your arms long, with your shoulders down and your middle tight.',
    'Move slowly. Stop when your arms drop below shoulder height.',
  ]],
  // Conditioning
  [['burpee', 'burpees'], [
    'From standing, put your hands on the floor and step or jump your feet back.',
    'Lower your chest to the floor, then push back up.',
    'Bring your feet to your hands and jump up with your arms overhead.',
  ]],
  [['jumping jacks', 'jumping jack'], [
    'Stand tall with your arms at your sides.',
    'Jump your feet apart and bring your arms over your head.',
    'Jump back to the start. Land softly with your knees loose.',
  ]],
  [['jump rope', 'skipping rope'], [
    'Keep your elbows near your sides and turn the rope with your wrists.',
    'Jump just high enough to clear the rope.',
    'Land softly on the balls of your feet.',
  ]],
  [['battle ropes', 'battle rope'], [
    'Stand with your knees bent, back flat, one rope end in each hand.',
    'Whip your arms up and down to send waves down the ropes.',
    'Keep the waves going until the time is up. Keep breathing.',
  ]],
  [['hiit'], [
    'Warm up for about five minutes.',
    'Go hard for a short time, such as 20 to 40 seconds.',
    'Go easy until you can breathe again, then repeat. Cool down at the end.',
  ]],
  [['assault bike', 'air bike'], [
    'Set the seat so your knee is a little bent at the bottom of the pedal.',
    'Push and pull the handles while you pedal.',
    'Start steady. It gets hard fast.',
  ]],
  [['ski erg'], [
    'Stand facing the machine with your hands high on the handles.',
    'Brace your middle and pull down past your hips as you bend at the hips and knees.',
    'Stand tall again and let your arms float back up.',
  ]],
  [['incline treadmill walk', 'incline walk'], [
    'Start flat for a few minutes, then raise the incline.',
    'Walk tall with your arms swinging. Try not to hold the rails.',
    'Pick a speed you can hold for the whole time.',
  ]],
  [['outdoor run', 'running', 'run'], [
    'Start with a few easy minutes.',
    'Take short, quick steps and land softly under your body.',
    'On easy days, go slow enough to talk. Walk for a few minutes at the end.',
  ]],
  [['outdoor walk', 'walking', 'walk'], [
    'Walk tall with your shoulders loose and your arms swinging.',
    'Pick a pace that warms you up but still lets you talk.',
  ]],
  [['swimming', 'swim'], [
    'Start with a few easy lengths.',
    'Keep your body long and flat in the water and breathe out under it.',
    'Rest at the wall when your form gets messy.',
  ]],
  // Warm-up moves (lib/warmup.ts)
  [['march in place', 'marching in place'], [
    'Stand tall with your feet under your hips.',
    'Lift one knee to about hip height and swing the other arm forward.',
    'Change sides at an easy, steady pace. Land softly.',
  ]],
  [['arm circles', 'arm circle'], [
    'Stand tall and hold your arms straight out to the sides.',
    'Draw small circles and slowly make them bigger. Keep your shoulders down.',
    'Do half forward, then half backward.',
  ]],
  [['arm swings', 'arm swing', 'cross body arm swings'], [
    'Stand tall with your arms straight out to the sides.',
    'Swing them across your chest in a hug, then open them wide again.',
    'Change which arm is on top each time. Keep it loose.',
  ]],
  [['ankle rocks', 'ankle rock', 'knee to wall'], [
    'Kneel on one knee with the other foot flat in front of you.',
    'Push the front knee forward over your toes. Keep the heel on the floor.',
    'Rock back and repeat, then change sides.',
  ]],
  [['leg swings', 'leg swing'], [
    'Stand on one leg with your hands on your hips, or hold a wall for balance.',
    'Swing the other leg forward and back like a pendulum. Start small.',
    'Keep your body tall and still. Then do the other leg.',
  ]],
  [['bodyweight squat', 'bodyweight squats', 'air squat'], [
    'Stand with your feet about shoulder width, toes turned out a little.',
    'Sit down between your hips with your chest up and your heels on the floor.',
    'Push the floor away and stand tall. Go slowly.',
  ]],
  [['inchworm', 'inchworms'], [
    'Stand tall, then fold forward and put your hands on the floor. Bend your knees if you need to.',
    'Walk your hands out until your body is one straight line.',
    'Walk your feet up to your hands with small steps, then stand up.',
  ]],
  [["world's greatest stretch", 'worlds greatest stretch'], [
    'Take a long step into a lunge and put both hands on the floor inside the front foot.',
    'Turn your chest to the front leg and reach that arm up to the ceiling. Look at your hand.',
    'Bring the hand down, step back and change sides.',
  ]],
  [['scapular push up', 'scapular push ups', 'scap push up'], [
    'Start at the top of a push-up, hands under your shoulders. Knees down makes it easier.',
    'Keep your arms straight and let your chest sink between your shoulder blades.',
    'Push the floor away until your upper back is round. Only the shoulder blades move.',
  ]],
  [['bird dog', 'bird dogs'], [
    'Start on your hands and knees with a flat back.',
    'Reach one arm forward and the opposite leg back until both are level with your body.',
    'Hold for a moment without tipping, come back, and change sides.',
  ]],
  [['side lunge', 'side lunges'], [
    'Stand with your feet wide apart, toes forward.',
    'Bend one knee and sit back over that foot. Keep the other leg straight and both feet flat.',
    'Reach down toward the floor, push back up, and change sides.',
  ]],
  [['kneeling back rotation'], [
    'Start on your hands and knees.',
    'Open one arm out and up to the ceiling. Follow your hand with your eyes.',
    'Keep your hips still, bring the hand down, then change sides.',
  ]],
  [['leg circles', 'leg circle', 'standing leg circles'], [
    'Stand on one leg with your hands on your hips. Hold a wall if you wobble.',
    'Draw slow circles with the other leg. Start small.',
    'Keep your body tall and your hips level. Then change sides.',
  ]],
  [['standing knee hug', 'knee hug'], [
    'Stand tall with your feet under your hips.',
    'Lift one knee and pull it gently to your chest with both hands.',
    'Stay tall for a moment, put the foot down, and change sides.',
  ]],
  // Yoga poses (lib/warmup.ts)
  [['puppy pose'], [
    'Start on your hands and knees.',
    'Walk your hands forward and let your chest sink. Keep your hips over your knees.',
    'Keep your arms long and breathe into your upper back.',
  ]],
  [['camel pose'], [
    'Kneel with your knees under your hips and your hands on your lower back.',
    'Lift your chest up, push your hips forward and lean back slowly.',
    'Hold your heels only if it feels easy. Stop if your lower back pinches.',
  ]],
  [['boat pose'], [
    'Sit with your knees bent, lean back a little and hold behind your thighs.',
    'Lift your feet and straighten your legs as far as you can.',
    'Keep your chest lifted and breathe. Bent knees make it easier.',
  ]],
  [['seated forward fold'], [
    'Sit tall with your legs long in front of you. Bend your knees a little if they feel tight.',
    'Breathe out and reach forward along your legs.',
    'Let your head relax and fold a little more with each breath out.',
  ]],
  [['supine twist', 'lying twist'], [
    'Lie on your back with your arms out to the sides and your knees bent over your hips.',
    'Let both knees sink to one side. Keep both shoulders on the floor.',
    'Breathe and let go, then change sides.',
  ]],
  [['mountain pose'], [
    'Stand tall with your feet under your hips and your weight even on both feet.',
    'Breathe in and reach both arms up. Keep your ribs and shoulders down.',
    'Breathe out and lower your arms. Keep going slowly.',
  ]],
  [['cat cow', 'cat cow stretch'], [
    'Start on your hands and knees, hands under your shoulders.',
    'Breathe in, let your belly drop and lift your chest.',
    'Breathe out, push the floor away and round your back. Move with your breath.',
  ]],
  [['thread the needle'], [
    'Start on your hands and knees.',
    'Slide one arm under the other, palm up, until that shoulder and your ear rest on the floor.',
    'Keep your hips over your knees and breathe. Then change sides.',
  ]],
  [['downward facing dog', 'downward dog', 'down dog'], [
    'From your hands and knees, tuck your toes and lift your hips up and back.',
    'Push the floor away and make a long line from your hands to your hips.',
    'Keep your knees a little bent. Press one heel down, then the other.',
  ]],
  [['low lunge', 'crescent low lunge'], [
    'Step one foot forward between your hands and rest the back knee on the floor.',
    'Let your hips sink forward. Keep the front knee over the ankle.',
    'Lift your chest and reach your arms up if that feels good. Then change sides.',
  ]],
  [['cobra pose', 'cobra'], [
    'Lie on your belly with your hands under your shoulders and your elbows close to your body.',
    'Press the tops of your feet down and slowly lift your chest. Keep your elbows bent.',
    'Keep your neck long and your shoulders away from your ears. Breathe.',
  ]],
  [['standing forward fold', 'forward fold'], [
    'Stand with your feet under your hips and your knees a little bent.',
    'Fold from your hips and let your head and arms hang.',
    'Breathe out and let go a little more. Roll up slowly at the end.',
  ]],
  [["child's pose", 'childs pose'], [
    'Kneel with your big toes together and your knees apart.',
    'Sit back to your heels and walk your hands forward until your forehead rests on the floor.',
    'Breathe slowly into your back.',
  ]],
  [['warrior ii', 'warrior 2'], [
    'Take a wide step. Turn the front foot forward and the back foot out to the side.',
    'Bend the front knee over the ankle. Reach your arms out level, front and back.',
    'Look over your front hand and keep your body tall. Then change sides.',
  ]],
  [['triangle pose'], [
    'Take a wide step with both legs straight. Turn the front foot forward.',
    'Reach over the front leg, rest that hand on your shin and lift the other arm up.',
    'Keep your chest open to the side and breathe. Then change sides.',
  ]],
  [['chair pose'], [
    'Stand with your feet together or hip width.',
    'Sit your hips back as if there is a chair and reach your arms up.',
    'Keep your heels down and your chest lifted.',
  ]],
  [['seated twist', 'easy twist'], [
    'Sit tall with your legs crossed.',
    'Put one hand on the opposite knee and the other hand on the floor behind you.',
    'Grow tall as you breathe in and turn a little more as you breathe out. Then change sides.',
  ]],
  [['wrist circles', 'wrist circle'], [
    'Stand tall with your elbows bent at your sides.',
    'Turn your hands in slow, full circles. Keep your arms still.',
    'Do half one way, then half the other way.',
  ]],
  [['chest opener', 'dynamic chest stretch'], [
    'Stand tall and hold both arms straight in front of you, palms together.',
    'Open your arms wide until you feel a stretch across your chest.',
    'Bring your hands back together. Keep your shoulders down.',
  ]],
  [['overhead reach', 'dynamic back stretch'], [
    'Stand tall with your arms at your sides.',
    'Swing both arms up in front of you until they are over your head.',
    'Reach tall for a moment, then let them swing back down.',
  ]],
  [['standing side bend', 'side bend'], [
    'Stand with your feet about hip width and one arm over your head.',
    'Bend straight to the other side. Do not lean forward or back.',
    'Come back up slowly. Then do the other side.',
  ]],
  [['torso twist', 'standing torso twist'], [
    'Stand tall with your hands on your hips.',
    'Turn your chest and shoulders slowly to one side. Keep your feet still.',
    'Come back to the front. Then do the other side.',
  ]],
  [['toe touch', 'toe touches'], [
    'Stand tall and reach both arms over your head.',
    'Fold from your hips and reach down toward your toes. Keep your knees soft.',
    'Roll back up and reach tall again.',
  ]],
  [['knee circles', 'knee circle'], [
    'Stand with your feet together, knees a little bent, hands on your hips.',
    'Move your knees in small, slow circles. Keep your feet flat.',
    'Do half one way, then half the other way.',
  ]],
  [['hip hinge'], [
    'Stand with your feet hip width, knees soft, hands on your hips.',
    'Push your hips back and lean forward with a flat back.',
    'Stop when you feel the back of your thighs, then stand tall and squeeze your glutes.',
  ]],
  [['high knees', 'high knee'], [
    'Run on the spot and lift each knee to about hip height.',
    'Swing your arms like in a run. Keep your body tall.',
    'Land softly on the front of your feet.',
  ]],
  [['butt kicks', 'butt kick'], [
    'Run on the spot and kick each heel up toward your glutes.',
    'Keep your knees pointing down and your body tall.',
    'Stay light on your feet.',
  ]],
  [['pogo hops', 'pogo hop', 'pogo jumps'], [
    'Stand tall with your feet hip width and your elbows bent.',
    'Hop low with both feet. Bounce from your ankles, your knees stay almost straight.',
    'Land softly on the front of your feet and hop again at once.',
  ]],
  [['shoulder taps', 'shoulder tap', 'plank shoulder taps'], [
    'Start at the top of a push-up with your feet wide. Knees down makes it easier.',
    'Lift one hand and touch the other shoulder.',
    'Put it down and change hands. Keep your hips still and level.',
  ]],
  [['fire hydrant', 'fire hydrants'], [
    'Start on your hands and knees with a flat back.',
    'Lift one bent knee out to the side until it is about hip height.',
    'Lower it slowly. Finish one side, then do the other.',
  ]],
  [['floor y raise', 'prone y raise'], [
    'Lie on your belly with your arms long in front of you in a Y, thumbs up.',
    'Lift both arms with your upper back. Keep looking at the floor.',
    'Hold for a moment, then lower slowly.',
  ]],
  [['warrior i', 'warrior 1'], [
    'Take a long step back and bend your front knee. Keep it over the ankle.',
    'Press the back heel down and turn your hips to the front.',
    'Reach both arms up and breathe. Then change sides.',
  ]],
  [['tree pose'], [
    'Stand tall and put your weight on one leg.',
    'Put the other foot on your inner thigh or your calf. Never on the knee.',
    'Bring your palms together and reach up. Look at one point. Then change sides.',
  ]],
  [['pigeon pose', 'pigeon'], [
    'From your hands and knees, bring one knee forward behind your wrist and slide the other leg back.',
    'Keep your hips level. Put a pillow under the hip if it does not reach the floor.',
    'Fold forward over the front leg and breathe. Ease off if your knee hurts. Then change sides.',
  ]],
  [['butterfly pose', 'butterfly stretch'], [
    'Sit tall, put the soles of your feet together and let your knees open.',
    'Hold your feet and grow tall.',
    'Let your knees sink by themselves. Do not push them down.',
  ]],
  [['wide leg seated fold', 'wide leg seated forward fold'], [
    'Sit tall with your legs wide and your toes up.',
    'Reach both hands along one leg and fold from your hips.',
    'Breathe out and go a little lower. Then do the other side.',
  ]],
  [['knee to chest', 'knee to chest stretch'], [
    'Lie on your back with both legs long.',
    'Hug one knee to your chest with both hands.',
    'Keep the other leg and your shoulders on the floor. Then change sides.',
  ]],
  [['upward facing dog', 'upward dog'], [
    'Lie on your belly with your hands beside your ribs.',
    'Press your hands down, straighten your arms and lift your chest and hips.',
    'Keep your shoulders away from your ears. Stay low with bent elbows if your back pinches.',
  ]],
];

const key = (name: string): string =>
  name.trim().toLowerCase().replace(/[-–]+/g, ' ').replace(/\s+/g, ' ');

const BY_NAME = new Map<string, string[]>(
  STEPS.flatMap(([names, steps]) => names.map((n) => [key(n), steps] as [string, string[]])),
);

/** Our own short steps for an exercise by name; empty when there are none. */
export function everydaySteps(name: string | null | undefined): string[] {
  return name ? BY_NAME.get(key(name)) ?? [] : [];
}

/** Every name with steps, for the test. */
export const everydayStepNames = (): string[] => STEPS.flatMap(([names]) => names);
