/**
 * "Use Overload in ChatGPT or Claude": the link and the setup steps the
 * Connect screen (app/connect-ai.tsx) shows.
 *
 * The link is the MCP server (supabase/functions/mcp, through the Vercel
 * forwarder in mcp-proxy/). It is written into every sign-in token, so it
 * must remain stable once people connect.
 *
 * Claude's steps follow what claude.ai showed on 2026-11-10/11. ChatGPT's use
 * its exact words as seen on chatgpt.com in iPhone Safari on 2026-11-30:
 * Plugins, then +, then Add custom MCP server; a name and the link; keep
 * OAuth, tick I understand, tap Create; then sign in and tap Allow. Re-check
 * them when either app moves its settings. Custom connectors are added on the
 * website, not in the phone apps, so the screen opens the website in the
 * phone's browser (browserUrl below, openApp in app/connect-ai.tsx).
 */

export const MCP_URL = 'https://mcp.tryoverload.app';

/** The link without https://, as the step card shows it. */
export const MCP_HOST = MCP_URL.replace(/^https?:\/\//, '');

export type AiApp = 'claude' | 'chatgpt';

export const AI_APPS: { id: AiApp; label: string }[] = [
  { id: 'claude', label: 'Claude' },
  { id: 'chatgpt', label: 'ChatGPT' },
];

export const CONNECT_STEPS: Record<AiApp, string[]> = {
  claude: [
    'On claude.ai, open Customize, then Connectors.',
    'Tap Add, then Add custom connector. Name it Overload and paste your link as the URL.',
    'Tap Add, then Connect. Sign in with your Overload account and tap Allow.',
  ],
  chatgpt: [
    'On chatgpt.com, open Plugins, then tap +.',
    'Tap Add custom MCP server. Name it Overload and paste your link as the URL.',
    'Keep OAuth, tick I understand, then tap Create. Sign in with your Overload account and tap Allow.',
  ],
};

/**
 * The short version of CONNECT_STEPS, one card each on the Connect screen.
 * Step 1 is the Copy link button itself; the long steps above sit behind
 * "Full steps and what it can change".
 */
export type ShortStep = {
  title: string;
  detail: string;
  /** What to type in the app's form, shown as small label/value rows. */
  fields?: { label: string; value: string }[];
};

/** Step 2's form: the same in both apps. */
const FORM_FIELDS = [
  { label: 'Name', value: 'Overload' },
  { label: 'URL', value: 'Paste your link' },
];

export const SHORT_STEPS: Record<AiApp, ShortStep[]> = {
  claude: [
    { title: 'Copy your link', detail: MCP_HOST },
    { title: 'Add it on claude.ai', detail: 'In Connectors, tap Add, then Add custom connector.', fields: FORM_FIELDS },
    { title: 'Tap Add, then Connect', detail: 'Sign in with your Overload account and allow.' },
  ],
  chatgpt: [
    { title: 'Copy your link', detail: MCP_HOST },
    { title: 'Add it on chatgpt.com', detail: 'In Plugins, tap +, then Add custom MCP server.', fields: FORM_FIELDS },
    { title: 'Tap Create, then sign in', detail: 'Keep OAuth and tick I understand first. Then tap Allow.' },
  ],
};

/** Where "Open ChatGPT" / "Open Claude" goes after the link is copied.
 *  Both checked in a browser 2026-11-14 (each page has an Add button). */
export const APP_SETTINGS_URL: Record<AiApp, string> = {
  claude: 'https://claude.ai/customize/connectors',
  chatgpt: 'https://chatgpt.com/plugins',
};

/**
 * The link the Open button hands to the phone's own browser (Safari, or the
 * default browser on Android), where the user is already signed in. Not the
 * in-app browser sheet: on iOS it keeps no sign-in, so ChatGPT showed "Log in"
 * (2026-11-30). Not the ChatGPT or Claude app: neither lets you add a custom
 * connector.
 *
 * chatgpt.com lists /plugins as an iOS universal link (claude.ai lists many
 * paths), so a plain link would open the installed app. Both sites'
 * apple-app-site-association files exclude any URL with the fragment
 * #no_universal_links (checked 2026-11-30), so iOS opens Safari.
 */
export function browserUrl(app: AiApp): string {
  return `${APP_SETTINGS_URL[app]}#no_universal_links`;
}

export type StepMark = 'done' | 'next' | 'todo';

/**
 * How each of the three step cards looks. Step 1 is done only after a real
 * copy; a failed copy (the user copies the link by hand) still moves the
 * screen on to step 2. Opening the app moves it to step 3. With no plan, no
 * step is lit: the button sells the plan instead.
 */
export function stepMarks(s: { copied: boolean; copyFailed: boolean; opened: boolean; needsPlan: boolean }): StepMark[] {
  const current = s.opened ? 2 : s.copied || s.copyFailed ? 1 : 0;
  return [0, 1, 2].map((i) => {
    if (i < current) return i === 0 && !s.copied ? 'todo' : 'done';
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
