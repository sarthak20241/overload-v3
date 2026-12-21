// deno test --allow-all lib/coachBlocks.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { coachBlocksPlainText, parseChoices, parseCoachBlocks, replyChoices } from './coachBlocks.ts';
import { formPictureUrl } from './formPicture.ts';

const BENCH_TABLE = `Your bench this month:

| Date | Exercise | Top set |
|------|----------|---------|
| Sep 1 | Bench Press | 80 kg |
| Oct 16 | Flat Bench Press | 82.5 kg |

Trending up.`;

Deno.test('a pipe table becomes a table, not text with pipes', () => {
  const blocks = parseCoachBlocks(BENCH_TABLE);
  assertEquals(blocks.map((b) => b.type), ['paragraph', 'table', 'paragraph']);
  const t = blocks[1];
  if (t.type !== 'table') throw new Error('expected a table');
  assertEquals(t.header, ['Date', 'Exercise', 'Top set']);
  assertEquals(t.rows.length, 2);
  // Number columns line up on the right; words stay left.
  assertEquals(t.align, ['left', 'left', 'right']);
});

Deno.test('a chart fence becomes a chart with numeric points', () => {
  const blocks = parseCoachBlocks('Here it is.\n\n```chart\n{"kind":"line","title":"Bench","unit":"kg","points":[["Sep 1",80],["Sep 8","82.5"]],"goal":85}\n```');
  const c = blocks[1];
  if (c.type !== 'chart') throw new Error('expected a chart');
  assertEquals(c.kind, 'line');
  assertEquals(c.points, [{ label: 'Sep 1', value: 80 }, { label: 'Sep 8', value: 82.5 }]);
  assertEquals(c.goal, 85);
});

Deno.test('a stats fence becomes stat tiles', () => {
  const blocks = parseCoachBlocks('```stats\n[{"label":"Volume","value":"4,915 kg","note":"+12%"},{"label":"Sets","value":18}]\n```');
  assertEquals(blocks, [{ type: 'stats', items: [
    { label: 'Volume', value: '4,915 kg', note: '+12%' },
    { label: 'Sets', value: '18', note: undefined },
  ] }]);
});

Deno.test('broken chart JSON becomes a quiet note, never raw JSON', () => {
  const blocks = parseCoachBlocks('Look:\n\n```chart\n{"kind":"line","points":[["a",1]\n```\n\nDone.');
  assertEquals(blocks.map((b) => b.type), ['paragraph', 'broken', 'paragraph']);
  assertEquals(blocks.some((b) => b.type === 'paragraph' && b.text.includes('{')), false);
});

Deno.test('while streaming, a half-written chart is a placeholder', () => {
  const blocks = parseCoachBlocks('Look:\n\n```chart\n{"kind":"line","poi', true);
  assertEquals(blocks.map((b) => b.type), ['paragraph', 'pending']);
});

Deno.test('while streaming, a table whose last row is arriving waits for it', () => {
  const partial = '| Date | Top set |\n|---|---|\n| Sep 1 | 80 |\n| Oct 1';
  const blocks = parseCoachBlocks(partial, true);
  const t = blocks[0];
  if (t.type !== 'table') throw new Error('expected a table');
  assertEquals(t.rows, [['Sep 1', '80']]);
});

Deno.test('a paragraph line followed by bullets keeps both', () => {
  const blocks = parseCoachBlocks('**Pull-ups**:\n- 8 reps\n- 6 reps\n\n1. first\n2. second');
  assertEquals(blocks.map((b) => b.type), ['paragraph', 'list', 'list']);
  const ordered = blocks[2];
  if (ordered.type !== 'list') throw new Error('expected a list');
  assertEquals(ordered.ordered, true);
});

Deno.test('copy text turns charts and tables into readable lines', () => {
  const text = coachBlocksPlainText('```chart\n{"kind":"bar","title":"Sets","points":[["Mon",9],["Wed",12]]}\n```\n\n' + BENCH_TABLE);
  assertEquals(text.includes('Sets: Mon 9, Wed 12'), true);
  assertEquals(text.includes('Sep 1 | Bench Press | 80 kg'), true);
  assertEquals(text.includes('```'), false);
});

Deno.test('a two-series line keeps both series, first one leading', () => {
  const blocks = parseCoachBlocks('```chart\n{"kind":"line","series":[{"name":"This month","points":[["W1",2100],["W2",2250]]},{"name":"Target","points":[["W1",2350],["W2",2350]]}]}\n```');
  const c = blocks[0];
  if (c.type !== 'chart') throw new Error('expected a chart');
  assertEquals(c.name, 'This month');
  assertEquals(c.points.map((p) => p.value), [2100, 2250]);
  assertEquals(c.compare?.name, 'Target');
  assertEquals(c.compare?.points.length, 2);
});

Deno.test('a donut keeps only positive slices and needs two', () => {
  const ok = parseCoachBlocks('```chart\n{"kind":"donut","unit":"g","points":[["Protein",105],["Carbs",172],["Fat",0]]}\n```');
  assertEquals(ok[0].type === 'chart' && ok[0].kind === 'donut' ? ok[0].points.length : -1, 2);
  // One slice is not a split: a quiet note, not a full ring.
  const one = parseCoachBlocks('```chart\n{"kind":"donut","points":[["Protein",105]]}\n```');
  assertEquals(one.map((b) => b.type), ['broken']);
});

Deno.test('a progress fence needs a positive target per bar', () => {
  const blocks = parseCoachBlocks('```progress\n[{"label":"Protein","value":105,"target":115,"unit":"g"},{"label":"Steps","value":4000,"target":0}]\n```');
  assertEquals(blocks, [{ type: 'progress', items: [{ label: 'Protein', value: 105, target: 115, unit: 'g' }] }]);
  assertEquals(coachBlocksPlainText('```progress\n[{"label":"Protein","value":105,"target":115,"unit":"g"}]\n```'), 'Protein: 105 / 115 g');
});

Deno.test('a fence the model forgot to close keeps the rest of the reply', () => {
  const blocks = parseCoachBlocks('Look:\n\n```chart\n{"kind":"bar","points":[["Mon",9],["Wed",12]]}\n\nThat is your week. Rest on Sunday.');
  assertEquals(blocks.map((b) => b.type), ['paragraph', 'chart', 'paragraph']);
  const last = blocks[2];
  assertEquals(last.type === 'paragraph' ? last.text : '', 'That is your week. Rest on Sunday.');
});

Deno.test('while streaming, a row with no closing pipe yet stays in the table', () => {
  const partial = '| Date | Top set |\n|---|---|\n| Sep 1 | 80 |\n| Oct 1 | 82';
  const blocks = parseCoachBlocks(partial, true);
  assertEquals(blocks.map((b) => b.type), ['table']);
  const t = blocks[0];
  assertEquals(t.type === 'table' ? t.rows : [], [['Sep 1', '80']]);
  // A header still being written is a placeholder, never raw pipes.
  assertEquals(parseCoachBlocks('Here:\n\n| Date | Top', true).map((b) => b.type), ['paragraph', 'pending']);
});

Deno.test('a numbered list keeps its own first number; a year is not a list', () => {
  const blocks = parseCoachBlocks('3. Add a set\n4. Drop the weight\n\n2024. Great year for squats.');
  assertEquals(blocks[0], { type: 'list', ordered: true, items: ['Add a set', 'Drop the weight'], start: 3 });
  assertEquals(blocks[1].type, 'paragraph');
});

Deno.test('a bar chart is capped at what fits a phone; an unclosed code fence keeps its blank lines', () => {
  const many = Array.from({ length: 40 }, (_, i) => `["d${i}",${i + 1}]`).join(',');
  const bar = parseCoachBlocks('```chart\n{"kind":"bar","points":[' + many + ']}\n```')[0];
  assertEquals(bar.type === 'chart' ? bar.points.length : -1, 16);
  const code = parseCoachBlocks('```ts\nconst a = 1;\n\nconst b = 2;');
  assertEquals(code, [{ type: 'paragraph', text: 'const a = 1;\n\nconst b = 2;' }]);
});

// ── Form clips ───────────────────────────────────────────────────────────────
// Drona names exercises in a fence tagged clip; the app plays a loop for each
// one it has a clip for (components/coach/CoachBlocks.tsx resolves the names).

Deno.test('a clip fence becomes a clips block with one name per line', () => {
  const blocks = parseCoachBlocks('Keep your back flat.\n\n```clip\nBarbell Row\nSeated Cable Rows\n```\n\nPull to the hip.');
  assertEquals(blocks, [
    { type: 'paragraph', text: 'Keep your back flat.' },
    { type: 'clips', names: ['Barbell Row', 'Seated Cable Rows'] },
    { type: 'paragraph', text: 'Pull to the hip.' },
  ]);
});

Deno.test('clip names lose list marks and quotes, and stop at three', () => {
  const blocks = parseCoachBlocks('```clip\n- "Squat"\n* Deadlift\n1. Bench Press\nPull-Up\n```');
  assertEquals(blocks, [{ type: 'clips', names: ['Squat', 'Deadlift', 'Bench Press'] }]);
});

Deno.test('a clip fence still arriving draws nothing, and an empty one draws nothing', () => {
  assertEquals(parseCoachBlocks('Watch this.\n\n```clip\nBarbell Ro', true), [{ type: 'paragraph', text: 'Watch this.' }]);
  assertEquals(parseCoachBlocks('```clip\n\n```'), []);
});

Deno.test('a finished reply whose clip fence never closed keeps the text after it', () => {
  const blocks = parseCoachBlocks('```clip\nSquat\n\nBrace before you go down.');
  assertEquals(blocks, [
    { type: 'clips', names: ['Squat'] },
    { type: 'paragraph', text: 'Brace before you go down.' },
  ]);
});

Deno.test('copied or read-aloud text leaves clips out', () => {
  assertEquals(coachBlocksPlainText('Hinge at the hip.\n\n```clip\nRomanian Deadlift\n```'), 'Hinge at the hip.');
});

// ── A drawn form picture ─────────────────────────────────────────────────────
// The server draws it and writes the fence; the app builds the address itself.

const PIC = '11111111-2222-4333-8444-555555555555';

Deno.test('a picture fence becomes a picture block between the words', () => {
  const blocks = parseCoachBlocks('Tuck your elbows.\n\n```picture\n{"id":"' + PIC + '","caption":"About 45 degrees"}\n```\n\nStart light.');
  assertEquals(blocks, [
    { type: 'paragraph', text: 'Tuck your elbows.' },
    { type: 'picture', id: PIC, caption: 'About 45 degrees' },
    { type: 'paragraph', text: 'Start light.' },
  ]);
});

Deno.test('a picture fence can only name a file id, never an address', () => {
  for (const id of ['https://evil.example/x.jpg', '../../secret', '', PIC + '/../x']) {
    assertEquals(parseCoachBlocks('```picture\n' + JSON.stringify({ id, caption: 'x' }) + '\n```'), [], id);
  }
  assertEquals(parseCoachBlocks('```picture\nnot json\n```'), []);
  assertEquals(
    formPictureUrl(PIC, 'https://abc.supabase.co/'),
    `https://abc.supabase.co/storage/v1/object/public/form-pictures/${PIC}`,
  );
  assertEquals(formPictureUrl(PIC, undefined), null);
});

Deno.test('a picture still arriving is a placeholder, and copies as its caption', () => {
  assertEquals(parseCoachBlocks('```picture\n{"id":"111', true), [{ type: 'pending', what: 'picture' }]);
  assertEquals(coachBlocksPlainText('Tuck.\n\n```picture\n{"id":"' + PIC + '","caption":"About 45 degrees"}\n```'), 'Tuck.\n\nAbout 45 degrees');
});

Deno.test("choices: options to tap, one or several, read whole or not at all", () => {
  const reply = 'Which one is it?\n\n```choices\n{"question":"Which back machine is it?","multi":false,"options":["Seated cable row","Lat pulldown","Back extension","Lat pulldown"]}\n```';
  const blocks = parseCoachBlocks(reply);
  assertEquals(blocks[1], { type: "choices", question: "Which back machine is it?", multi: false, options: ["Seated cable row", "Lat pulldown", "Back extension"] });
  assertEquals(replyChoices(reply)?.options.length, 3);
  // Multi, with {label} objects too.
  const multi = parseChoices('{"question":"Which days?","multi":true,"options":[{"label":"Mon"},{"label":"Wed"},"Fri"]}');
  assertEquals(multi?.multi, true);
  assertEquals(multi?.options, ["Mon", "Wed", "Fri"]);
  // One option is no choice; bad JSON leaves the words, never raw JSON.
  assertEquals(parseChoices('{"options":["Only"]}'), null);
  assertEquals(parseCoachBlocks("Pick one.\n\n```choices\n{oops\n```").map((b) => b.type), ["paragraph"]);
  // Still arriving: a placeholder.
  assertEquals(parseCoachBlocks('```choices\n{"options":["a"', true).at(-1), { type: "pending", what: "choices" });
  // Only the last block of a reply can be answered.
  assertEquals(replyChoices('```choices\n{"options":["a","b"]}\n```\n\nMore words after.'), null);
  // Copy text names the options.
  assert(coachBlocksPlainText(reply).includes("- Back extension"));
});
