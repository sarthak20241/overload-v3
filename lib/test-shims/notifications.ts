// Stand-in for lib/notifications in Deno tests (lib/offerNotice.test.ts):
// keeps the one price note that would be set on the phone. `slow` holds the
// phone's answer back, for a change of mind while a note is being set.
export const phone: {
  allowed: boolean;
  note: { title: string; seconds: number } | null;
  slow: Promise<void> | null;
  /** Called when the phone is asked to set a note. */
  asked: (() => void) | null;
} = { allowed: true, note: null, slow: null, asked: null };
export const scheduleOfferNotice = async (copy: { title: string; body: string }, seconds: number) => {
  phone.asked?.();
  if (phone.slow) await phone.slow;
  phone.note = phone.allowed ? { title: copy.title, seconds } : null;
  return phone.allowed;
};
export const cancelOfferNotice = () => { phone.note = null; return Promise.resolve(); };
