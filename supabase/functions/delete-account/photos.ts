// The cloud copies of a person's progress photos (migration 20261223140000).
// Rows go with the account in the database; files do not, so they are deleted
// here, BEFORE the account. If a file cannot be deleted the account stays and
// the app shows an error: photos of a person's body must never be left behind
// with nobody able to ask for them.

const BUCKET = "progress-photos";
const PAGE = 100;

type Result<T> = Promise<{ data: T | null; error: { message: string } | null }>;
export interface Files {
  list(folder: string, options: { limit: number }): Result<{ name: string }[]>;
  remove(paths: string[]): Result<unknown[]>;
}
export interface Storage { from(bucket: string): Files }

/** Deletes every photo file of the account. Returns how many. Throws when one is left. */
export async function deletePhotoFiles(storage: Storage, userId: string): Promise<number> {
  const files = storage.from(BUCKET);
  let deleted = 0;
  for (;;) {
    const { data, error } = await files.list(userId, { limit: PAGE });
    if (error) {
      // The bucket is not there yet: no photo was ever stored.
      if (/bucket not found/i.test(error.message)) return deleted;
      throw new Error(error.message);
    }
    if (!data || data.length === 0) return deleted;
    const { data: gone, error: failed } = await files.remove(data.map((f) => `${userId}/${f.name}`));
    if (failed) throw new Error(failed.message);
    // Nothing went and no error: stop, or this would go on forever.
    if (!gone || gone.length === 0) throw new Error("photo files were not deleted");
    deleted += gone.length;
  }
}
