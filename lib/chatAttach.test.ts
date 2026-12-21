// The Drona chat box: paperclip, words, one round button.
//
//   deno test --allow-all lib/chatAttach.test.ts
//
// What it pins: the round button is the mic with nothing to send, send with
// words or a file, stop while Drona replies, and a clip in progress keeps the
// mic; the caps match the server's; the request carries the files of this
// turn only; an older turn says a file was sent; the flag is off by default.

import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import {
  attachmentsPayload, attachShows, base64Bytes, canAddFile, CHAT_ATTACH_FLAG_FALLBACK, CHAT_ATTACH_MAX_FILES,
  CHAT_ATTACH_MAX_TOTAL_BYTES, chatRoundSlot, hasSendable, sentFiles, turnTextWithFiles, type PendingChatFile,
} from "./chatAttach.ts";
import * as server from "../supabase/functions/ai-coach/chatAttachments.ts";
import { sentTurns } from "./coachTurns.ts";
import { attachHttpMessage, fileTurnError, ATTACH_COPY } from "./chatAttach.ts";

const base = { loading: false, hasSendable: false, micAvailable: true, micBusy: false };

Deno.test("round button: mic when empty, send with words or a file, stop while replying", () => {
  assertEquals(chatRoundSlot(base), "mic");
  assertEquals(chatRoundSlot({ ...base, hasSendable: true }), "send");
  assertEquals(chatRoundSlot({ ...base, loading: true }), "stop");
  assertEquals(chatRoundSlot({ ...base, loading: true, hasSendable: true }), "stop");
  // The main chat queues words typed mid-reply; with nothing typed it still stops.
  assertEquals(chatRoundSlot({ ...base, loading: true, hasSendable: true, queue: true }), "queue");
  assertEquals(chatRoundSlot({ ...base, loading: true, queue: true }), "stop");
  // No mic on this build: send stays (dim) so the row is never empty.
  assertEquals(chatRoundSlot({ ...base, micAvailable: false }), "send");
  // A clip in progress keeps the mic even once words land.
  assertEquals(chatRoundSlot({ ...base, micBusy: true, hasSendable: true }), "mic");
});

Deno.test("sendable: words or a file", () => {
  assertFalse(hasSendable("   ", []));
  assert(hasSendable("hi", []));
  assert(hasSendable("", [{}]));
});

Deno.test("caps match the server's", () => {
  assertEquals(CHAT_ATTACH_MAX_FILES, server.CHAT_ATTACH_MAX_FILES);
  assertEquals(CHAT_ATTACH_MAX_TOTAL_BYTES, server.CHAT_ATTACH_MAX_TOTAL_BYTES);
  const four = new Array(CHAT_ATTACH_MAX_FILES).fill({ bytes: 10 });
  assertEquals(canAddFile(four, 10), "too_many");
  assertEquals(canAddFile([{ bytes: CHAT_ATTACH_MAX_TOTAL_BYTES - 5 }], 10), "too_large");
  assertEquals(canAddFile([{ bytes: 10 }], 10), "ok");
  assertEquals(base64Bytes(btoa("abcd")), 4);
  assertEquals(base64Bytes(btoa("abcde")), 5);
});

Deno.test("the request carries this turn's files; the chat keeps no base64", () => {
  const f: PendingChatFile = { id: "1", kind: "pdf", media_type: "application/pdf", data: "JVBERi0x", bytes: 6, uri: "file:///a.pdf", name: "bloods.pdf" };
  assertEquals(attachmentsPayload([f]), [{ type: "pdf", media_type: "application/pdf", data: "JVBERi0x", name: "bloods.pdf" }]);
  const kept = JSON.stringify(sentFiles([f]));
  assertFalse(kept.includes("JVBERi0x"), kept);
});

Deno.test("an older turn says a file was sent", () => {
  assertEquals(turnTextWithFiles("hi", undefined), "hi");
  const t = turnTextWithFiles("what about this", [{ kind: "image" }, { kind: "image" }, { kind: "pdf", name: "plan.pdf" }]);
  assert(t.startsWith("what about this\n"), t);
  assert(t.includes("2 photos") && t.includes("plan.pdf"), t);
  assert(turnTextWithFiles("", [{ kind: "image" }]).includes("a photo"));
});

Deno.test("paperclip is off until the flag says on", () => {
  assertFalse(attachShows(null));
  assertFalse(attachShows(CHAT_ATTACH_FLAG_FALLBACK));
  assert(attachShows("on"));
});

Deno.test("only role and words go to the server: a turn's saved files never do", () => {
  const out = sentTurns(
    [{ id: "1", role: "user", content: "look", files: [{ kind: "image", uri: "file:///x.jpg" }] } as never],
    { maxTurns: 10 },
  );
  assertEquals(out, [{ role: "user", content: "look" }]);
});

Deno.test("room for the words: 4 full files in base64 stay a long way under the 7 MB body cap", () => {
  const b64 = Math.ceil(CHAT_ATTACH_MAX_TOTAL_BYTES / 3) * 4;
  assert(7_000_000 - b64 >= 900_000, `${7_000_000 - b64}`);
});

Deno.test("a refused or failed turn with files says so, not 'something broke'", () => {
  assertEquals(attachHttpMessage(400, JSON.stringify({ error: "Up to 4 files." }), true), "Up to 4 files.");
  assertEquals(attachHttpMessage(413, "", true), ATTACH_COPY.tooLarge);
  // No files: the normal error path.
  assertEquals(attachHttpMessage(400, JSON.stringify({ error: "x" }), false), null);
  assertEquals(attachHttpMessage(500, "", true), null);
  // A generic failure on a turn with files points at the file; others stay.
  assertEquals(fileTurnError("generic", "generic", true), ATTACH_COPY.sendFailed);
  assertEquals(fileTurnError("offline", "generic", true), "offline");
  assertEquals(fileTurnError("generic", "generic", false), "generic");
});
