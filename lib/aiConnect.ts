/**
 * "Use Overload in ChatGPT, Claude, Grok or Muse": the links, the prompt and the
 * setup steps the Connect screen (app/connect-ai.tsx) shows.
 *
 * ChatGPT and Claude list Overload in their own directories (checked
 * 2026-12-29), so the person opens our page there, taps Connect and signs in.
 * No link to copy, and no steps for adding a custom server.
 *
 * Grok has no page for us, but anybody can add a server by its link, also on a
 * free account (a real sign-in and get_profile worked on grok.com, 2026-12-29).
 * It signs in with its own public ID (grok.com/oauth/mcp-client.json), so there
 * is nothing but the link to paste.
 *
 * Meta Muse has no page to add a server on: the person sends it a prompt and
 * Muse builds the connector. Its connector cannot register itself with our
 * sign-in (Clerk), so the prompt carries a Client ID made for Muse.
 *
 * The link is the MCP server (supabase/functions/mcp, through the Vercel
 * forwarder in mcp-proxy/). It is written into every sign-in token, so it
 * must remain stable once people connect.
 */

export const MCP_URL = 'https://mcp.tryoverload.app';

export type AiApp = 'chatgpt' | 'claude' | 'grok' | 'muse';

/** ChatGPT first: more people already use it. */
export const AI_APPS: { id: AiApp; label: string }[] = [
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'claude', label: 'Claude' },
  { id: 'grok', label: 'Grok' },
  { id: 'muse', label: 'Muse' },
];

/**
 * 'plugin': open our page in its directory. 'link': copy our link, add it as a
 * custom connector. 'prompt': copy a prompt, send it.
 */
export type SetupKind = 'plugin' | 'link' | 'prompt';
export const SETUP_KIND: Record<AiApp, SetupKind> = {
  chatgpt: 'plugin',
  claude: 'plugin',
  grok: 'link',
  muse: 'prompt',
};

/** The public OAuth client made for Muse in Clerk: no secret, PKCE. */
export const MUSE_CLIENT_ID = 'jKS0Ahm1rWxQfqmi';

/**
 * What the person sends to Muse. The same text as tryoverload.app/muse
 * (overload-website app/muse/prompt.ts): change both. The tool names come from
 * supabase/functions/mcp.
 */
export const MUSE_PROMPT = [
  "Please add a custom connector for my fitness app Overload.",
  "",
  `Server URL: ${MCP_URL}`,
  "Auth: OAuth with PKCE, public client",
  `Client ID: ${MUSE_CLIENT_ID}`,
  "Client secret: none, leave it empty",
  "Scopes: profile, email, offline_access",
  "",
  "When the Overload sign-in page opens, I'll sign in with the same account I use in the Overload app and approve access. Once connected, call get_profile and tell me my goal and targets so I know it worked.",
  "",
  'Then save the following as a reusable skill called "Overload", and use it in every future conversation whenever I ask about my food, workouts, weight or plan:',
  "",
  "Overload is my fitness app, with an AI coach called Drona. Its tools read and change only my own data.",
  "Reading: start with get_profile for goals, targets and units. One day of food: get_day_nutrition; a range: get_nutrition_history. Workouts: list_workouts, then get_workout. One lift over time: search_exercises, then get_exercise_history. Training load: get_weekly_volume. Weight: get_body_weight. Plan: get_plan. Weekly notes: get_insights. Facts: get_facts. Programs: list_programs. Answer with the numbers the tools return, in my units, next to my targets.",
  "Logging: food with log_food (amount, calories, macros), then say the day's new total. Workouts: search_exercises, then log_workout. Fix with update_food_entry or update_workout; undo with delete_food_entries or delete_workout, and ask me before removing anything. Workouts logged in the app can't be removed from here.",
  "Planning: read get_planning_guide before creating or changing a program. save_routine, create_program, update_program, end_program and delete_program change my plan: say what will change and ask me for a clear yes first.",
  "Not for Overload: general questions not about my data, and pain, injury or medical questions. Don't diagnose; suggest a doctor or physiotherapist.",
].join('\n');

/** What the Copy button copies; null when the app needs nothing pasted. */
export const COPY_TEXT: Record<SetupKind, string | null> = {
  plugin: null,
  link: MCP_URL,
  prompt: MUSE_PROMPT,
};

export type ShortStep = { title: string; detail: string };

/** One card each on the Connect screen. */
export const SHORT_STEPS: Record<AiApp, ShortStep[]> = {
  chatgpt: [
    { title: 'Open Overload in ChatGPT', detail: 'Our plugin page opens in your browser.' },
    { title: 'Tap Connect', detail: 'Log in to ChatGPT first if it asks.' },
    { title: 'Sign in to Overload', detail: 'Use the account you have in this app, then tap Allow.' },
  ],
  claude: [
    { title: 'Open Overload in Claude', detail: 'Our page in its directory opens in your browser.' },
    { title: 'Tap Connect', detail: 'Log in to Claude first if it asks.' },
    { title: 'Sign in to Overload', detail: 'Use the account you have in this app, then tap Allow.' },
  ],
  // Grok's own words on grok.com/connectors, 2026-12-29.
  grok: [
    { title: 'Copy your link', detail: 'You paste it in Grok.' },
    { title: 'Add a custom connector', detail: 'The button is at the end of Grok’s app list. Name it Overload, paste the link as the Server URL, then tap Add MCP.' },
    { title: 'Sign in to Overload', detail: 'Use the account you have in this app, then tap Allow.' },
  ],
  muse: [
    { title: 'Copy the setup prompt', detail: 'It tells Muse how to connect.' },
    { title: 'Send it to Muse', detail: 'Paste it into a new chat.' },
    { title: 'Sign in to Overload', detail: 'Use the account you have in this app, then tap Allow.' },
  ],
};

/**
 * Where the Open button goes. ChatGPT: our plugin's page (another plugin is
 * also called Overload, so never a search). Claude: our listing, by the id its
 * directory gives us. Grok: its list of connectors. Muse: a chat.
 */
export const APP_URL: Record<AiApp, string> = {
  chatgpt: 'https://chatgpt.com/plugins/plugin_asdk_app_6af43b7bad188191b95117122a3e7796',
  claude: 'https://claude.ai/directory/c9d71fc9-fea8-4c2a-9de4-0ea1d321ecbe',
  grok: 'https://grok.com/connectors?stay_in_browser=true',
  muse: 'https://muse.ai/chat',
};

/**
 * The link the Open button hands to the phone. ChatGPT and Claude open in the
 * phone's own browser (Safari, or the default browser on Android), not the
 * in-app sheet: on iOS that keeps no sign-in (2026-11-30). Both sites list
 * these paths as app links and exclude any URL with the fragment
 * #no_universal_links, so iOS stays in Safari. The setup is seen to work on
 * the websites; nobody has checked it inside the two phone apps yet.
 *
 * Grok has a switch of its own for this: its app leaves any URL with
 * stay_in_browser=true to the browser, on iPhone and on Android.
 *
 * Muse is only a chat, so its own app may take the link: muse.ai lists /chat
 * as an app link (checked 2026-12-29). In a browser with no sign-in, /chat
 * goes to the muse.ai front page.
 */
export function openUrl(app: AiApp): string {
  return SETUP_KIND[app] === 'plugin' ? `${APP_URL[app]}#no_universal_links` : APP_URL[app];
}

export type StepMark = 'done' | 'next' | 'todo';

/**
 * How each of the three step cards looks. With a plugin, step 1 is opening it.
 * With a link or a prompt, step 1 is the copy and step 2 is using it: a failed copy
 * (the person copies it by hand) still moves on, but never claims step 1. With
 * no plan, no step is lit: the button sells the plan instead.
 */
export function stepMarks(s: {
  kind: SetupKind; copied: boolean; copyFailed: boolean; opened: boolean; needsPlan: boolean;
}): StepMark[] {
  const current = s.kind === 'plugin'
    ? (s.opened ? 1 : 0)
    : s.opened ? 2 : s.copied || s.copyFailed ? 1 : 0;
  return [0, 1, 2].map((i) => {
    if (i < current) return s.kind !== 'plugin' && i === 0 && !s.copied ? 'todo' : 'done';
    if (i === current && !s.needsPlan) return 'next';
    return 'todo';
  });
}

/** Things to try first. Each one uses a tool the connector has. */
export const TRY_ASKING = [
  'Log 2 eggs and toast for breakfast.',
  'How did my bench press move this month?',
  'Was I under my calories this week?',
  'Write my next leg day for this phase and save it as a routine.',
  'What has Drona AI noticed about my training this month?',
  'Add a deload week to the end of my plan.',
];

/** The "connect your AI later" card's state per account (lib/connectNudge.ts). */
export type ConnectNudge = 'later' | 'done' | 'dismissed';

/** Should the dashboard card show? Only after Do it later, and only while
 *  the account can use the connector (a lapsed plan cannot connect). */
export function showConnectNudge(state: ConnectNudge | null, hasConnector: boolean): boolean {
  return state === 'later' && hasConnector;
}

/** Does the success screen lead with "Connect your AI"? A Connect buyer, and
 *  anyone who came in for the connector (context 'connect'), whatever plan
 *  they picked: Pro includes the connector too. A Pro buyer from the coach
 *  path keeps today's next step. */
export function connectFirstAfterPurchase(o: { boughtConnect: boolean; context: string | null }): boolean {
  return o.boughtConnect || o.context === 'connect';
}
