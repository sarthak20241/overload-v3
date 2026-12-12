// Stand-in for lib/notifications in Deno tests (lib/offerNotice.test.ts):
// keeps the one price note that would be set on the phone.
export const phone: { allowed: boolean; note: { title: string; seconds: number } | null } = { allowed: true, note: null };
export const scheduleOfferNotice = (copy: { title: string; body: string }, seconds: number) => {
  phone.note = phone.allowed ? { title: copy.title, seconds } : null;
  return Promise.resolve(phone.allowed);
};
export const cancelOfferNotice = () => { phone.note = null; return Promise.resolve(); };
