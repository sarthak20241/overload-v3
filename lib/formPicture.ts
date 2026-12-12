/**
 * The address of a picture Drona drew (supabase/functions/ai-coach/formPicture.ts).
 * A reply carries only the file's id; the address is built from this app's own
 * project, so no reply can make the app load a picture from anywhere else.
 * Pure: tested in lib/coachBlocks.test.ts.
 */
export function formPictureUrl(id: string, supabaseUrl: string | undefined): string | null {
  if (!supabaseUrl || !id) return null;
  return `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/form-pictures/${encodeURIComponent(id)}.jpg`;
}
