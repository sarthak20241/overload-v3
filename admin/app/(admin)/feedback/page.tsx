/**
 * Feedback: what people sent from the app (Profile > Send Feedback, or when the
 * app asked), newest first. Source: bug_reports, read by is_admin().
 */
import { getSupabaseServerClient } from '@/lib/supabase';
import { loadPeople } from '@/lib/people';
import { AlertCircle, Megaphone } from 'lucide-react';

export const dynamic = 'force-dynamic';

interface Row {
  id: string;
  user_id: string | null;
  title: string;
  description: string | null;
  category: string;
  source?: string;
  app_version: string | null;
  platform: string | null;
  created_at: string;
}

export default async function FeedbackPage() {
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase
    .from('bug_reports')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(300);
  const rows = (data ?? []) as Row[];
  const people = await loadPeople(rows.map((r) => r.user_id));

  return (
    <div className="h-screen overflow-y-auto">
      <div className="px-8 py-5 border-b border-border">
        <h1 className="text-xl font-semibold text-fg flex items-center gap-2">
          <Megaphone size={18} />
          Feedback
        </h1>
        <p className="text-xs text-muted-fg mt-0.5">Problems and feature requests from the app · newest first · max 300</p>
      </div>

      {error && (
        <div className="mx-8 mt-4 p-3 rounded-md border border-danger/30 bg-danger/10 flex items-center gap-2">
          <AlertCircle size={14} className="text-danger" />
          <span className="text-sm text-danger">Failed to load: {error.message}</span>
        </div>
      )}

      <div className="px-8 py-6">
        {rows.length === 0 && !error ? (
          <p className="text-sm text-muted-fg">Nothing yet.</p>
        ) : (
          <div className="rounded-lg border border-border bg-card divide-y divide-border/60">
            {rows.map((r) => (
              <div key={r.id} className="p-4">
                <div className="flex flex-wrap items-baseline gap-2 mb-1.5 text-[10px] text-text-muted">
                  <span className="px-1.5 py-0.5 rounded border border-border text-fg font-bold uppercase tracking-wide">
                    {r.category === 'idea' ? 'feature request' : r.category}
                  </span>
                  <span>{new Date(r.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
                  <span>· {r.source === 'prompt' ? 'we asked' : 'from Profile'}</span>
                  <span>· {r.platform ?? '?'} {r.app_version ?? ''}</span>
                  {r.user_id && people[r.user_id] && (
                    <span className="text-fg select-all">
                      {[people[r.user_id].name, people[r.user_id].email].filter(Boolean).join(' · ')}
                    </span>
                  )}
                  <span className="font-mono select-all">· {r.user_id ?? 'guest'}</span>
                </div>
                <p className="text-sm text-fg whitespace-pre-wrap break-words">
                  {r.description?.startsWith(r.title) ? r.description : [r.title, r.description].filter(Boolean).join('\n')}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
