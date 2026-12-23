// The run of user-sync, apart from index.ts so a test can import it.
//
// Clerk holds each person's name and email. This copies them into
// user_profiles.name and .email, so we can read who a person is from our own
// database. Every run reads all of Clerk's users (500 a request): a profile row
// is often made later than the Clerk account, so "changed since" would miss it.

export interface ClerkUser {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: { id: string; email_address: string }[] | null;
}

export interface Contact {
  id: string;
  name: string;
  email: string;
}

export interface SyncDeps {
  /** One page of Clerk users, oldest first. Throws on a failed request. */
  page(offset: number, limit: number): Promise<ClerkUser[]>;
  /** Writes the contacts to rows that exist. Returns how many rows changed. */
  save(contacts: Contact[]): Promise<number>;
}

export const PAGE = 500; // Clerk's own maximum
const MAX_PAGES = 200; // 100,000 people: a stop for a paging fault, not a real limit

/** Blank when Clerk has none (Apple can hide the name). The database keeps the old value then. */
export function toContact(u: ClerkUser): Contact {
  const emails = u.email_addresses ?? [];
  const primary = emails.find((e) => e.id === u.primary_email_address_id) ?? emails[0];
  return {
    id: u.id,
    name: [u.first_name, u.last_name].map((s) => s?.trim()).filter(Boolean).join(" "),
    email: primary?.email_address?.trim() ?? "",
  };
}

export async function runSync(deps: SyncDeps): Promise<{ clerk_users: number; changed: number }> {
  let seen = 0;
  let changed = 0;
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const users = await deps.page(i * PAGE, PAGE);
    seen += users.length;
    const contacts = users.map(toContact).filter((c) => c.name || c.email);
    if (contacts.length > 0) changed += await deps.save(contacts);
    if (users.length < PAGE) return { clerk_users: seen, changed };
  }
  throw new Error(`stopped after ${MAX_PAGES} pages`);
}
