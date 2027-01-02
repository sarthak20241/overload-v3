/**
 * Wraps the English words people read in tr(), so they can be translated.
 *
 *   node scripts/i18n/wrap.cjs            list what it would wrap (writes nothing)
 *   node scripts/i18n/wrap.cjs --write    wrap it
 *   node scripts/i18n/wrap.cjs --write app/foo.tsx lib/bar.ts
 *
 * It handles the plain places: text between JSX tags, labels, titles, toasts,
 * alerts, words picked by a condition. "{n} set{n === 1 ? '' : 's'}" becomes two
 * whole sentences, because other languages do not build a plural with an "s".
 * It never touches a string that is compared, used as a key, logged or sent.
 * Read the diff: a label that is also saved or sent to Drona must stay English.
 */
const ts = require('typescript');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const args = process.argv.slice(2);
const write = args.includes('--write');
const only = args.filter((a) => !a.startsWith('--'));

// Words for a model, for a developer or for a store file: never translated.
const SKIP_FILES = [
  /\.test\.tsx?$/, /\.d\.ts$/, /\.generated\.ts$/, /^app\/\(app\)\/admin\//, /^lib\/i18n/,
  /^components\/beam\//, /^components\/coach\/SignalOrb/, /^lib\/form\/(spec|api|patterns|engine)/,
  /^lib\/(aiConnect|analytics|coachTopic|onboardingProgram|onboardingDrona|workoutCoach|exerciseSteps|exerciseClipPick|exercises|foods|hevyImport|namedActivities|healthCardio|supabase|syncQueue|unitPrefs|glanceTask|exerciseSearch|exerciseSwaps|otaProps|healthExport|userInputs)\.ts$/,
  /^lib\/health\//, /^lib\/share\/draw/, /^constants\/theme/,
  /^lib\/(exerciseClips\.bundled|cardioLog|phaseBuildPrompt|musicLinks|exerciseFormSearch|netRetry|routineSave)\.ts$/, /^hooks\/useSwapCatalog/,
];
// Sentences for Drona, for a log or for the database, in files that also hold
// words people read: [file, what the text starts with].
const SKIP_TEXT = [
  [/./, /^(HTTP \{|Network error|Supabase not configured|Auth token timed|User cancelled|Payment pending approval|No program in response|Not signed in\.|no message|\{\w*cols\w*\})/i],
  [/AICoachModal/, /^(Name|Focus|Estimated duration|Rationale|Split|Days\/week|Day note|Title|Objective|Goal|Target weight|Target date|Start date|Exercises):|^ +(Diet|Fuel days|Activity|Job|Metrics|Diet note|Training|Week|Training note|Readiness):|^Phase \{i\}: \{name\} \(|^Intermediate$|^Design (my|a) |^I already follow my program|^I want to build a|^Here's my current|^(Push|Pull|Leg) Day$|^(Full|Upper) Body$|^Core$|^(Unknown|empty)/],
  [/analytics\.tsx/, /^This week: |Give me 3 short/],
  [/\(app\)\/exercises\.tsx|ExercisePickerSheet|coachWorkoutLog/, /^Other$/],
  [/nutrition\.tsx/, /^yes, look up/],
  [/chatAttach/, /^\[Sent|^a PDF \(|^\{photos\} photos/],
  [/chatCards/, /^the app said/],
  [/foodPhoto\.ts/, /^A photo of my meal/],
  [/fitnessGoals/, /^My goal in my own words/],
  [/goalIntake\.ts/, /^- |in my own words|^I answered your goal| \(I weigh|^My (goal|target)$|^What to work around/],
  [/insights\.ts/, /^(\w+|(Upper|Lower) Back|(Front|Side|Rear) Delts)$/],
  [/planEdit\.ts/, /^empty/],
  [/trainingPlace/, /^Equipment:/],
  // Names the code looks things up by: translated where they are shown.
  [/lib\/warmup\.ts/, /^(March in Place|Jumping Jacks|Knee Circles|Leg Circles|Torso Twist|Bodyweight Squat|First side|Other side)$/],
  [/analytics\.tsx/, /^(Upper Body|Arms|Core|Legs)$/],
  [/commitHold/, /^(Keep holding|Almost there)/],
  [/workout\/\[id\]|generatedPlan/, /^New Workout$/],
  [/lib\/spotlight\.ts/, /^(Next|Got it|Try it)$/],
];
// Words people read in a place the tool cannot tell (an error that is shown, a
// piece of a sentence): [file, text, with {x} for every value].
const FORCE_TEXT = [
  [/lib\/(coachAppActionApply|coachDiaryEdit|coachExerciseApply|coachFinishedWorkoutApply|coachRoutineApply|coachErrors|deleteOverloadAccount|stepsLog|sampleCharts)\.ts|useCoachDeviceAction|FoodOutboxHost/, /^(?!Barbell|Lat )[A-Z{].*[a-z]/],
  [/exercises\.tsx/, /^CLOSEST MATCHES$/],
  [/from-drona|\(app\)\/index/, /^(The (swap|old exercise|new target)|Set with Drona|Changed for today with Drona|Your session|Walk me through my .*|kcal \{x\}\{x\}| · fuel day|\{x\} (is up|follows) \{x\}\.)$/],
  [/history\.tsx/, /^(Under 5k|\{x\} steps|no steps|Today|activities or steps)$/],
  [/meal-builder|nutrition\.tsx/, /^(Meal|this meal|your diary|.* still in your diary\.|The food is in your diary, .*|.*back on the list\.)$/],
  [/profile\.tsx/, /^3 coach messages and/],
  [/quick-add|ParsedItemEditor/, / — you entered /],
  [/\(auth\)\/index/, /^(This account requires|Verification failed|Reset failed|Enter one of your|Enter your 6|your (email|phone))/],
  [/form-check/, /^(this lift|Try again in a moment\.)$/],
  [/goal-plan-pillar/, /^(Muscle|Lift|no (reading|workout|sleep recorded)|sessions a week in this phase|to come, can change|Protein|Carbs|Fat|h a night in this phase|, at target|my (training|food targets|recovery plan))$/],
  [/goal-plan\.tsx|PhaseDetail/, /percent (of the phase target|done)|^(Hold|Reach|Ended|By)$/],
  [/health\.tsx/, /^(My readiness is|Tell me about my|\{x\}: \{x\} latest|Readiness |no score$|Connect$|1 cardio|\{x\} cardio)/],
  [/onboarding\.tsx/, /^(, on track for|, \{x\} calories a day|I make your plan|If you fall|So you still)/],
  [/progress-photos|StorageCard/, /^(Before|After|Tap, then|Change|Today|In a few weeks|See what a sync)/],
  [/upgrade\.tsx/, /(free days start|free trial starts|to reach|I'll remind you|^Log in ChatGPT|^AI food log|^Workout tracker|^Unlimited|^A plan made)/],
  [/workout\/\[id\]/, /^Couldn't link every/],
  [/AICoachModal/, /^(How did my last workout|Plan my training week|How much protein|Drona AI is currently| over \{x\} days\/week$)/],
  [/CoachSheetHost/, /^Still on it/],
  [/WeightTrendCard|NutritionTrendsCard/, /^(7-day average|There|no full day yet|nothing logged|, goal)/],
  [/CoachBlocks/, /^Building a table/],
  [/PastChatsList/, /^\. Open now/],
  [/MaintenanceRow/, /in the last 4 weeks/],
  [/MealResultScreen|ParsedMealCard/, /^(saved meal|from label|built from parts)$/],
  [/NutritionGoalSheet/, /^(still ha|Saving)/],
  [/ExerciseClip\.tsx|RoutineDetailSheet|workoutCoachEdit|ResumeWorkoutPrompt/, /^(this exercise|the plan|an exercise|a different exercise|your workout)$/],
  [/NextPhaseCard|ProgramRoad|phaseBuildRules/, /^(under way|starts today|starts tomorrow|is under way|Now|days? to go|kcal to start)$/],
  [/ExerciseSwapList/, /^([a-z]+( [a-z]+)+|For this session only\.|Back to the session|No close match.*)$/],
  [/OfflineBanner/, /^Syncing/],
  [/ReadinessCard/, /^(on track|Log|last night)$/],
  [/UnitSwitch/, /^feet and inches$/],
  [/WidgetPicture/, /^(Protein|Carbs|Fat)$/],
  [/TodayLine/, /^5 min yoga/],
  [/TodaySuggestionCard/, /^this day as a routine$/],
  [/WarmupBlock/, /^(Continue|Start)$/],
  [/coachAppAction\.ts/, / · Quality/],
  [/coachDeviceAction/, /^(First|Last|Remove last) name/],
  [/coachFinishedWorkout\.ts/, /^(?!Exercise$|Workout$)[A-Z{].*[a-z].* |^(kg right|right reps|right RPE)$/],
  [/fitnessGoals/, /^(build muscle|get stronger|lose fat|build endurance|general fitness)$/],
  [/goalIntake\.ts/, /^(What weight are|Which lift, and|Is there a|e\.g\.|Nothing$)/],
  [/insights\.ts/, /^( Your \{x\} volume| Worth a look|I just |My \{x\}|I'm |I haven't)/],
  [/invite\.ts/, /^(1 friend|1 free|\{x\} free months|\{x\} of Pro|you get|we both|Not needed|From Apple)/],
  [/liveWords/, /^The box is full/],
  [/maintenance\.ts/, /^(full days logged|more (weigh-ins?|full days? of food))$/],
  [/notifications\.ts/, /^Price offers$/],
  [/paywallPlans/, /^(first (year|month)|LIMITED TIME)$/],
  [/phaseMetricHeadline/, /^(of 7|h a night|steps)|^\{x\} days$/],
  [/pillarData/, /^Up$/],
  [/programData/, /^(Phase \{x\}$|That )/],
  [/programNarrative/, /^12-Week/],
  [/quickOffer/, /^[A-Z][a-z]+day$/],
  [/readiness\.ts/, /^(resting heart rate vs|sleep vs|your )/],
  [/revenuecat/, /^The store/],
  [/tiers\.ts/, /^… days left$/],
  [/todayReason/, /^(full body|this session|\{x\} is your most rested)$/],
  [/variantSwap/, /^your (log|usual)$/],
  [/workoutGlance/, /^(Your workout|Warm-up, set|Set|All sets done)$/],
  [/xp\.ts/, /^[A-Z][a-z]+$/],
];
const forced = (f, raw) => FORCE_TEXT.some(([file, re]) => file.test(f) && re.test(raw));
const skipText = (f, s) => SKIP_TEXT.some(([file, re]) => file.test(f) && re.test(s));
const SKIP_CALLS = /(^|\.)(track|screen|capture|log|warn|error|info|debug|rpc|select|from|eq|neq|in|or|not|order|match|is|insert|update|upsert|invoke|fetch|includes|indexOf|startsWith|endsWith|split|replace|replaceAll|test|exec|getItem|setItem|removeItem|require|requireOptionalNativeModule|crashStep|Error|PurchaseError|FormCapError|has|get|set|delete|reportError|captureException|addEventListener|addListener|emit|openURL|parse|Date|RegExp|phase|zones|append|localeCompare|hologramGlow)$/;
const TOAST = /^(toast|t)\.(error|success|info|show|warn)$/;
const SKIP_PROPS = /^(muscle_group|category|target_muscle|swap_pattern|name|exercise|equipment|kind|type|id|key|value|screen|event|source|reason|facts|fact|context|prompt|coachPrompt|question|ask|say|seed|system|role|recordType|boxShadow|fontFamily|transform|d|path|url|uri|method|headers|Authorization|apikey|status|tag|slug|icon|color|notes|sayAs|asked|topic|instructions|mimeType|code|hint_text|legs|push|pull|upper|core|full|run|from|to|table|goal|outcome|step|where|door|variant|placement|pattern|match)$/;
const SKIP_ATTRS = /^(mode|action|name|icon|style|source|testID|id|href|path|d|transform|viewBox|keyboardType|screen|from|via|reason|kind|type|variant|color|fill|stroke|topic|context|prompt|seed|tourId|target|returnKeyType|textContentType|autoComplete|resizeMode|behavior|pointerEvents|nativeID|event|sort|key|value|muscle|exerciseName)$/;
const SKIP_VARS = /(^|_)(KEY|KEYS|SQL|PROMPT|PROMPTS|SYSTEM|URL|RE|COLS|COLUMNS|SELECT|HTML|MUSCLES?|MUSCLE_GROUPS|CATEGORIES|POPULAR|CARDIO|EQUIPMENT\w*|TAGS|NAMES_EN|EVENT)$|^(prompt|sql|html|url|context|facts|key|cols|select|message_for_drona|seed|reason)$/i;

/** Is this text that a person reads, and not an id, a class or a unit sign? */
function readable(s) {
  const v = s.replace(/\{\w+\}/g, ' ').trim();
  if (!/[A-Za-z]{2}/.test(v)) return false;
  if (/^[a-z]+([_:-][a-z]+)+$|^#[0-9a-f]{3,8}$/i.test(v) && !/^[A-Z]/.test(v)) return false;
  if (/^(Overload|Drona|Drona AI|Jev|Apple Health|Health Connect|ChatGPT|Claude|Grok|Muse|Hevy|Google|Apple|iOS|Android|YouTube|Instagram|OK|PR|PRs|RPE|RIR|kcal|kg|lbs|cm|km|mi|ft|oz|ml|min|sec|XP|HRV|AI|Pro|Connect|px|https?:.*)$/.test(v)) return false;
  return true;
}
/** Stricter, for strings whose place does not say they are shown. */
const sentence = (s) => readable(s) && (/^[A-Z“"'{][^_]*\s/.test(s) || /^[A-Z][a-z]{2,}$/.test(s)) && !/^[a-z]+(_[a-z]+)+$/.test(s) && !/[<>]|=>|^\[/.test(s);

const q = (s) => {
  if (!s.includes("'")) return `'${s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')}'`;
  if (!s.includes('"')) return `"${s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')}"`;
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
};

function varName(node, used) {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n)) n = n.expression;
  let name = 'x';
  const last = (e) => ts.isIdentifier(e) ? e.text
    : ts.isPropertyAccessExpression(e) ? (/^(length|count|size)$/.test(e.name.text) ? 'n' : /^(toLowerCase|toUpperCase|toFixed|toString|trim|toLocaleString)$/.test(e.name.text) ? last(e.expression) : e.name.text)
    : ts.isCallExpression(e) ? (ts.isPropertyAccessExpression(e.expression) ? last(e.expression) : e.arguments[0] ? last(e.arguments[0]) : last(e.expression))
    : ts.isBinaryExpression(e) ? last(e.left)
    : ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e) || ts.isAsExpression(e) ? last(e.expression) : 'x';
  name = last(n) || 'x';
  if (!/^[A-Za-z]\w*$/.test(name)) name = 'x';
  const text = node.getText();
  for (let i = 1; ; i++) {
    const c = i === 1 ? name : `${name}${i}`;
    if (!used.has(c) || used.get(c) === text) { used.set(c, text); return c; }
  }
}

const isText = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
const unwrap = (n) => { while (ts.isParenthesizedExpression(n)) n = n.expression; return n; };

/** parts: (string | ts.Expression)[] -> source of a tr() call, or null when there is nothing to translate. */
function build(parts, seen, depth = 0) {
  // A word picked by a condition inside a sentence: one whole sentence per case.
  const at = depth < 3 ? parts.findIndex((p) => {
    if (typeof p === 'string') return false;
    const u = unwrap(p);
    return ts.isConditionalExpression(u) && isText(unwrap(u.whenTrue)) && isText(unwrap(u.whenFalse));
  }) : -1;
  if (at >= 0) {
    const c = unwrap(parts[at]);
    const cond = c.condition.getText();
    const pick = (yes) => parts.flatMap((p) => {
      if (typeof p === 'string') return [p];
      const u = unwrap(p);
      if (ts.isConditionalExpression(u) && u.condition.getText() === cond) {
        const side = unwrap(yes ? u.whenTrue : u.whenFalse);
        return [isText(side) ? side.text : side];
      }
      return [p];
    });
    const a = build(pick(true), seen, depth + 1), b = build(pick(false), seen, depth + 1);
    if (!a || !b) return null;
    return `${cond} ? ${a} : ${b}`;
  }
  const used = new Map();
  let key = '';
  const vars = [];
  for (const p of parts) {
    if (typeof p === 'string') { key += p; continue; }
    const name = varName(p, used);
    key += `{${name}}`;
    const low = p.getText().match(/^([\s\S]*)\.toLowerCase\(\)$/);
    const src = low ? `lc(${low[1]})` : p.getText();
    if (!vars.some((v) => v[0] === name)) vars.push([name, src]);
  }
  if (!readable(key)) {
    // Nothing to translate in this case ("" or "{n}"): keep it as it was.
    if (depth === 0) return null;
    if (!vars.length) return q(key);
    return '`' + parts.map((p) => typeof p === 'string' ? p.replace(/[`\\$]/g, '\\$&') : '${' + p.getText() + '}').join('') + '`';
  }
  const lead = key.match(/^\s*/)[0], tail = key.match(/\s*$/)[0];
  seen.add(key);
  void lead; void tail;
  return vars.length ? `tr(${q(key)}, { ${vars.map(([n, s]) => n === s ? n : `${n}: ${s}`).join(', ')} })` : `tr(${q(key)})`;
}

const templateParts = (n) => [n.head.text, ...n.templateSpans.flatMap((s) => [s.expression, s.literal.text])].filter((p) => p !== '');

/** Where the string stands: 'show', 'maybe' or null (leave it alone). */
function place(node) {
  let c = node, p = node.parent;
  for (; p; c = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isArrayLiteralExpression(p) || ts.isSatisfiesExpression?.(p)) continue;
    if (ts.isConditionalExpression(p)) { if (p.condition === c) return null; continue; }
    if (ts.isBinaryExpression(p)) {
      const op = p.operatorToken.kind;
      if ([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.PlusToken].includes(op)) continue;
      if (op === ts.SyntaxKind.EqualsToken && p.right === c) return SKIP_VARS.test(p.left.getText().split('.').pop()) ? null : 'maybe';
      return null;
    }
    if (ts.isJsxExpression(p)) { if (ts.isJsxAttribute(p.parent)) continue; return 'show'; }
    if (ts.isJsxAttribute(p)) return SKIP_ATTRS.test(p.name.getText()) ? null : 'attr';
    if (ts.isPropertyAssignment(p)) {
      if (p.name === c) return null;
      if (SKIP_PROPS.test(p.name.getText().replace(/['"]/g, ''))) return null;
      // Inside a call that logs or sends?
      for (let a = p.parent; a; a = a.parent) {
        if (ts.isCallExpression(a) || ts.isNewExpression(a)) { const e = a.expression.getText(); if (TOAST.test(e) || /Alert/.test(e)) break; if (SKIP_CALLS.test(e) || /supabase/i.test(e)) return null; }
        if (ts.isBlock(a) || ts.isSourceFile(a)) break;
      }
      return 'maybe';
    }
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      if (p.expression === c) return null;
      const e = p.expression.getText();
      if (e === 'tr') return null;
      if (TOAST.test(e) || /^(Alert\.alert|set\w*(Error|Problem|Message|Notice|Hint))$/.test(e)) return 'show';
      if (SKIP_CALLS.test(e) || /supabase/i.test(e)) return null;
      return 'maybe';
    }
    if (ts.isVariableDeclaration(p)) return SKIP_VARS.test(p.name.getText()) ? null : 'maybe';
    if (ts.isReturnStatement(p) || ts.isArrowFunction(p)) return 'maybe';
    if (ts.isTemplateSpan(p)) return null; // the template itself is handled as one sentence
    return null;
  }
  return null;
}

const files = (only.length ? only : execSync('git ls-files app components lib hooks constants').toString().trim().split('\n'))
  .filter((f) => /\.tsx?$/.test(f) && !SKIP_FILES.some((re) => re.test(f)));

const report = [];
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  const seen = new Set();
  const edit = (from, to, text, how, node) => {
    edits.push([from, to, text]);
    report.push(`${f}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}\t${how}\t${text}`);
  };
  const jsxText = (s) => {
    // The rules JSX uses: lines are trimmed and joined with one space.
    const lines = s.split('\n');
    return lines.map((l, i) => (i > 0 ? l.replace(/^[ \t]+/, '') : l)).map((l, i) => (i < lines.length - 1 ? l.replace(/[ \t]+$/, '') : l)).filter((l) => l !== '').join(' ');
  };
  const decode = (s) => s.replace(/&apos;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&nbsp;/g, '\u00a0').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”').replace(/&rsquo;/g, '’');
  const visit = (n) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n)) return;
    if (ts.isCallExpression(n) && n.expression.getText() === 'tr') return;
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      const kids = n.children.filter((k) => !(ts.isJsxText(k) && jsxText(k.text) === '') && !(ts.isJsxExpression(k) && !k.expression));
      const hasText = kids.some((k) => ts.isJsxText(k) && /[A-Za-z]{2}/.test(k.text));
      const flat = kids.every((k) => ts.isJsxText(k) || (ts.isJsxExpression(k) && !hasJsx(k.expression)));
      if (hasText && flat) {
        const parts = kids.flatMap((k) => {
          if (ts.isJsxText(k)) return [decode(jsxText(k.text))];
          const e = unwrap(k.expression);
          if (isText(e)) return [e.text];
          if (ts.isTemplateExpression(e)) return templateParts(e);
          return [k.expression];
        });
        const out = build(parts, seen);
        if (out) { edit(kids[0].getFullStart() + lead(kids[0]), kids.at(-1).getEnd() - trail(kids.at(-1)), `{${out}}`, 'jsx', kids[0]); n.openingElement && ts.forEachChild(n.openingElement, visit); return; }
      } else if (hasText) {
        for (const k of kids) {
          if (!ts.isJsxText(k)) { visit(k); continue; }
          const text = decode(jsxText(k.text));
          if (!readable(text)) continue;
          const a = text.match(/^\s*/)[0], b = text.match(/\s*$/)[0];
          const out = build([text.trim()], seen);
          if (out) edit(k.getFullStart() + lead(k), k.getEnd() - trail(k), `${a && "{' '}"}{${out}}${b && "{' '}"}`, 'jsx-part', k);
        }
        n.openingElement && ts.forEachChild(n.openingElement, visit);
        return;
      }
    }
    if (isText(n) || ts.isTemplateExpression(n)) {
      const raw0 = isText(n) ? n.text : templateParts(n).map((p) => typeof p === 'string' ? p : '{x}').join('');
      const cmp = ts.isBinaryExpression(n.parent) && /^[!=]==?$/.test(n.parent.operatorToken.getText());
      const where = !cmp && !ts.isCaseClause(n.parent) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n) && forced(f, raw0) ? 'show' : place(n);
      const parts = isText(n) ? [n.text] : templateParts(n);
      const raw = parts.map((p) => typeof p === 'string' ? p : '{x}').join('');
      if (where && (where === 'maybe' ? sentence(raw) || (!isText(n) && readable(raw) && /\s/.test(raw.replace(/\{x\}/g, '')) && !/[<>/=_]|px/.test(raw)) : readable(raw) && !(where === 'attr' && /^[a-z]+([A-Z-][a-z]+)*$/.test(raw)))) {
        const out = skipText(f, raw.replace(/\{x\}/g, '{x}')) || skipText(f, build(parts, new Set())?.match(/^tr\(['"](.*?)['"][,)]/)?.[1] ?? '') ? null : build(parts, seen);
        if (out) {
          const text = out.startsWith('tr(') ? out : `(${out})`;
          const brace = ts.isJsxAttribute(n.parent);
          edit(n.getStart(), n.getEnd(), brace ? `{${text}}` : text, where, n);
          return;
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  function hasJsx(e) { let y = false; (function w(x) { if (!x || y) return; if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x) || ts.isJsxFragment(x)) { y = true; return; } ts.forEachChild(x, w); })(e); return y; }
  function lead(k) { return ts.isJsxText(k) ? (k.text.match(/^\s*\n\s*/)?.[0].length ?? 0) : 0; }
  function trail(k) { return ts.isJsxText(k) ? (k.text.match(/\s*\n\s*$/)?.[0].length ?? 0) : 0; }
  visit(sf);
  if (!edits.length || !write) continue;
  let out = src;
  for (const [a, b, text] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + text + out.slice(b);
  if (!/\btr\b[^;]*from '[^']*i18n(\.ts)?'/.test(src)) {
    const rel = path.relative(path.dirname(f), 'lib/i18n.ts');
    const names = /\blc\(/.test(out) && !/\blc\(/.test(src) ? '{ lc, tr }' : '{ tr }';
    const line = f.startsWith('lib/') ? `import ${names} from '${rel.startsWith('.') ? rel : './' + rel}';\n` : `import ${names} from '@/lib/i18n';\n`;
    // After the last import, so a leading comment or directive stays on top.
    const imports = ts.createSourceFile(f, out, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS).statements.filter(ts.isImportDeclaration);
    const at = imports.length ? out.indexOf('\n', imports.at(-1).getEnd()) + 1 : (out.match(/^\s*(\/\*[\s\S]*?\*\/\s*|\/\/.*\n\s*)*/)?.[0].length ?? 0);
    out = out.slice(0, at) + line + out.slice(at);
  }
  fs.writeFileSync(f, out);
}
console.log(report.join('\n'));
console.error(`${report.length} places in ${new Set(report.map((r) => r.split(':')[0])).size} files${write ? ', wrapped' : ''}`);
