// Progress photos for the user's own assistant. They are photos of a body, so
// two yeses are needed, both given in the Overload app: the cloud copy, and
// "let my AI see them" (progress_photo_cloud.ai). Both are read again on every
// call, so switching it off works at once.

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import type { Tool, ToolResult } from "./protocol.ts";
import { answer, type Ctx, r1, refuse } from "./tools.ts";

export const PHOTO_ID = /^[a-z0-9-]{8,64}$/;

/** Reads one file. The tool checks first that the id is one of this user's photos. */
export const photoFiles = (
  // deno-lint-ignore no-explicit-any
  db: SupabaseClient<any, "public", any>,
) =>
async (userId: string, id: string): Promise<string> => {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(userId) || !PHOTO_ID.test(id)) throw new Error("bad photo path");
  const { data, error } = await db.storage.from("progress-photos").download(`${userId}/${id}.jpg`);
  if (error || !data) throw new Error(error?.message ?? "no photo file");
  return encodeBase64(await data.arrayBuffer());
};

const OFF = "The user has not shared progress photos with AI assistants. Photos stay on their phone unless they choose " +
  "otherwise. If they want to share them: Overload app, Goal & Plan, Progress photos, sync to the Overload cloud, " +
  "then switch on AI access.";

async function shared(ctx: Ctx): Promise<ToolResult | null> {
  const yes = await ctx.data.photoYes(ctx.userId);
  return yes?.state === "on" && yes.ai === true ? null : refuse(OFF);
}

const out = (r: Record<string, unknown>) => ({ id: r.id, date: r.taken_on, pose: r.pose, weight_kg: r1(r.weight_kg) });

const listProgressPhotos: Tool = {
  name: "list_progress_photos",
  title: "List progress photos",
  description: "The progress photos the user chose to share, newest first: date, pose (front, side, back) and body weight in kg. " +
    "No pictures. To compare, take two of the same pose and open each with get_progress_photo.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
  async run(_a, raw) {
    const ctx = raw as Ctx;
    const no = await shared(ctx);
    if (no) return no;
    return answer({ photos: (await ctx.data.progressPhotos(ctx.userId)).map(out) });
  },
};

const getProgressPhoto: Tool = {
  name: "get_progress_photo",
  title: "Open a progress photo",
  description: "One progress photo of the user, as a picture. It is a private photo of their body: open it only when " +
    "the user asks about their photos or how their body changed. Say what you can see, and that light, pose and " +
    "distance change how a body looks. Do not guess a body fat number as a fact, and do not judge their looks.",
  inputSchema: {
    type: "object",
    properties: { photo_id: { type: "string", description: "The id from list_progress_photos." } },
    required: ["photo_id"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  async run(a, raw) {
    const ctx = raw as Ctx;
    const no = await shared(ctx);
    if (no) return no;
    const row = (await ctx.data.progressPhotos(ctx.userId)).find((r) => r.id === a.photo_id);
    if (!row) return refuse("No such photo. Use an id from list_progress_photos.");
    if (!ctx.photoFile) return refuse("Photos cannot be opened right now.");
    const data = await ctx.photoFile(ctx.userId, String(row.id));
    return { ...answer(out(row)), images: [{ data, mimeType: "image/jpeg" }] };
  },
};

export const PHOTO_TOOLS: Tool[] = [listProgressPhotos, getProgressPhoto];
