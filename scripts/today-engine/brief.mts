/**
 * Print the brief the Today agent reads, for one real person. Read only.
 *
 *   USER_ID=user_... npx tsx scripts/today-engine/brief.mts
 *   USER_ID=user_... AT=2026-12-08T01:00:00Z npx tsx scripts/today-engine/brief.mts   # as it stood then
 *   ALL=1 npx tsx scripts/today-engine/brief.mts   # everyone with a plan who trained in 30 days: sizes and gaps only
 *
 * It is private data: do not commit or paste what it prints.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { buildBrief } from '../../supabase/functions/_shared/todayBrief.ts';
import { readBrief } from '../../supabase/functions/_shared/todayBriefRead.ts';

const file = process.env.ENV_FILE ?? new URL('../../.env.local', import.meta.url);
const env = Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const db = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const now = process.env.AT ? new Date(process.env.AT) : new Date();

if (process.env.ALL) {
  const { data: progs } = await db.from('coach_programs').select('user_id').eq('status', 'active');
  const { data: done } = await db.from('workouts').select('user_id').gte('finished_at', new Date(now.getTime() - 30 * 86_400_000).toISOString());
  const trained = new Set((done ?? []).map((w) => w.user_id));
  const users = [...new Set((progs ?? []).map((p) => p.user_id))].filter((u) => trained.has(u));
  for (const [i, u] of users.entries()) {
    const text = buildBrief(await readBrief(db, u, now));
    console.log(`person ${i + 1}: ${text.length} characters, about ${Math.round(text.length / 3.6)} tokens. Not known: ${text.split('## NOT KNOWN')[1].replace(/\n- /g, ' | ').trim()}`);
  }
} else {
  if (!process.env.USER_ID) throw new Error('USER_ID=user_... (or ALL=1)');
  const text = buildBrief(await readBrief(db, process.env.USER_ID, now));
  console.log(text);
  console.error(`${text.length} characters, about ${Math.round(text.length / 3.6)} tokens`);
}
