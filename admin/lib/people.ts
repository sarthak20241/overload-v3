/**
 * Who a Clerk user id is: name and email from our own database, kept in step
 * with Clerk by the user-sync function. The RPC refuses anyone but an admin.
 * A failed read gives no names, never a broken page.
 */
import { getSupabaseServerClient } from '@/lib/supabase';

export interface Person { name: string; email: string }

export async function loadPeople(ids: (string | null | undefined)[]): Promise<Record<string, Person>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))].slice(0, 1000);
  if (unique.length === 0) return {};
  try {
    const sb = await getSupabaseServerClient();
    const { data, error } = await sb.rpc('admin_user_profiles', { p_user_ids: unique });
    if (error) {
      console.error('loadPeople:', error.message);
      return {};
    }
    const people: Record<string, Person> = {};
    for (const p of (data ?? []) as { clerk_user_id: string; name: string | null; email: string | null }[]) {
      people[p.clerk_user_id] = { name: p.name?.trim() ?? '', email: p.email?.trim() ?? '' };
    }
    return people;
  } catch (e) {
    console.error('loadPeople:', e);
    return {};
  }
}
