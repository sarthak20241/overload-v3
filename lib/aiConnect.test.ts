// deno test --allow-all lib/aiConnect.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  AI_APPS,
  APP_URL,
  connectFirstAfterPurchase,
  COPY_TEXT,
  MCP_URL,
  MUSE_CLIENT_ID,
  MUSE_PROMPT,
  openUrl,
  SETUP_KIND,
  SHORT_STEPS,
  showConnectNudge,
  stepMarks,
  TRY_ASKING,
} from './aiConnect.ts';

Deno.test('the connector link uses the public Overload MCP URL', () => {
  assertEquals(MCP_URL, 'https://mcp.tryoverload.app');
});

Deno.test('every app has three short steps; no long dashes in any copy', () => {
  for (const a of AI_APPS) assertEquals(SHORT_STEPS[a.id].length, 3, a.id);
  const all = [
    ...Object.values(SHORT_STEPS).flat().flatMap((s) => [s.title, s.detail]),
    ...TRY_ASKING,
    MUSE_PROMPT,
  ];
  for (const line of all) assert(!/[\u2014\u2013]/.test(line), line);
});

const plugin = { kind: 'plugin' as const, copied: false, copyFailed: false, opened: false, needsPlan: false };
const prompt = { ...plugin, kind: 'prompt' as const };
const link = { ...plugin, kind: 'link' as const };

Deno.test('ChatGPT and Claude need no copy: opening our page is step 1', () => {
  assertEquals(SETUP_KIND, { chatgpt: 'plugin', claude: 'plugin', grok: 'link', muse: 'prompt' });
  assertEquals(stepMarks(plugin), ['next', 'todo', 'todo']);
  assertEquals(stepMarks({ ...plugin, opened: true }), ['done', 'next', 'todo']);
});

Deno.test('Muse: copy the prompt, send it, sign in', () => {
  assertEquals(stepMarks(prompt), ['next', 'todo', 'todo']);
  assertEquals(stepMarks({ ...prompt, copied: true }), ['done', 'next', 'todo']);
  assertEquals(stepMarks({ ...prompt, copied: true, opened: true }), ['done', 'done', 'next']);
});

Deno.test('Grok: copy the link, add it, sign in', () => {
  assertEquals(COPY_TEXT[SETUP_KIND.grok], MCP_URL);
  assertEquals(stepMarks(link), ['next', 'todo', 'todo']);
  assertEquals(stepMarks({ ...link, copied: true }), ['done', 'next', 'todo']);
  assertEquals(stepMarks({ ...link, copied: true, opened: true }), ['done', 'done', 'next']);
  assertEquals(stepMarks({ ...link, copyFailed: true }), ['todo', 'next', 'todo']);
});

Deno.test('the Grok steps use the words on its page, and its link stays in the browser', () => {
  const words = SHORT_STEPS.grok.flatMap((s) => [s.title, s.detail]).join(' ');
  for (const w of ['Add a custom connector', 'Name', 'Server URL', 'Add MCP']) assert(words.includes(w), w);
  // Its app takes every grok.com link but those with this in it.
  assertEquals(new URL(openUrl('grok')).searchParams.get('stay_in_browser'), 'true');
  assertEquals(openUrl('grok'), APP_URL.grok);
});

Deno.test('a failed copy still moves on to step 2, but never claims step 1', () => {
  assertEquals(stepMarks({ ...prompt, copyFailed: true }), ['todo', 'next', 'todo']);
});

Deno.test('with no plan no step is lit', () => {
  assertEquals(stepMarks({ ...plugin, needsPlan: true }), ['todo', 'todo', 'todo']);
  assertEquals(stepMarks({ ...prompt, needsPlan: true }), ['todo', 'todo', 'todo']);
});

Deno.test('the Muse prompt carries all it needs to sign in, and no secret', () => {
  assert(MUSE_PROMPT.includes(`Server URL: ${MCP_URL}\n`));
  assert(MUSE_PROMPT.includes(`Client ID: ${MUSE_CLIENT_ID}\n`));
  assert(MUSE_PROMPT.includes('Client secret: none'));
  assert(MUSE_PROMPT.includes('offline_access'));
});

Deno.test('every tool the Muse prompt names is a real connector tool', () => {
  const dir = new URL('../supabase/functions/mcp/', import.meta.url);
  let src = '';
  for (const f of Deno.readDirSync(dir)) {
    if (f.name.endsWith('.ts') && !f.name.endsWith('.test.ts')) src += Deno.readTextFileSync(new URL(f.name, dir));
  }
  const named = new Set(MUSE_PROMPT.match(/\b(?:get|list|log|search|update|delete|save|create|end)_[a-z_]+/g));
  assert(named.size > 15, String(named.size));
  for (const tool of named) assert(new RegExp(`name: ["']${tool}["']`).test(src), tool);
});

Deno.test('the success screen leads with connecting for Connect, and for anyone who came for it', () => {
  assertEquals(connectFirstAfterPurchase({ boughtConnect: true, context: null }), true);
  // Pro includes the connector: a Pro buyer who came in for it sets it up too.
  assertEquals(connectFirstAfterPurchase({ boughtConnect: false, context: 'connect' }), true);
  // A Pro buyer from the coach path keeps today's next step.
  assertEquals(connectFirstAfterPurchase({ boughtConnect: false, context: null }), false);
  assertEquals(connectFirstAfterPurchase({ boughtConnect: false, context: 'cap_chat' }), false);
});

Deno.test('the dashboard card shows only after Do it later, while the plan lasts', () => {
  assertEquals(showConnectNudge('later', true), true);
  assertEquals(showConnectNudge('later', false), false);
  assertEquals(showConnectNudge('done', true), false);
  assertEquals(showConnectNudge('dismissed', true), false);
  assertEquals(showConnectNudge(null, true), false);
});

Deno.test('Open goes to our own page, in the browser; Muse to a chat', () => {
  // Another ChatGPT plugin is called Overload too, so the link names ours by id.
  assertEquals(openUrl('chatgpt'), 'https://chatgpt.com/plugins/plugin_asdk_app_6af43b7bad188191b95117122a3e7796#no_universal_links');
  assertEquals(openUrl('claude'), 'https://claude.ai/directory/c9d71fc9-fea8-4c2a-9de4-0ea1d321ecbe#no_universal_links');
  assertEquals(openUrl('muse'), 'https://muse.ai/chat');
});
