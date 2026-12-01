// Drona chat attachments: photos and PDFs on the turn the user sends.
//
//   deno test --allow-all supabase/functions/ai-coach/chatAttachments.test.ts
//
// What it pins: no attachments = exactly today's request; only chat modes take
// them; the type a file claims must match its first bytes; size and count caps;
// the blocks ride ONLY on the last user turn, before its words; an empty
// message still gets words; nothing of the file goes in the trace.

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  CHAT_ATTACH_MAX_FILES,
  CHAT_ATTACH_MAX_TOTAL_BYTES,
  attachmentTraceView,
  readChatAttachments,
  withAttachments,
} from "./chatAttachments.ts";

// Smallest valid heads, padded so the base64 is a multiple of 4.
const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes, ...new Array(24).fill(0)));
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0]);
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF = b64([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]); // %PDF-1.7

Deno.test("no attachments: exactly today's request", () => {
  assertEquals(readChatAttachments({}, "chat"), { kind: "none" });
  assertEquals(readChatAttachments({ attachments: [] }, "chat"), { kind: "none" });
});

Deno.test("only chat and live workout take attachments", () => {
  const body = { attachments: [{ type: "image", media_type: "image/jpeg", data: JPEG }] };
  assertEquals(readChatAttachments(body, "chat").kind, "files");
  assertEquals(readChatAttachments(body, "live_workout").kind, "files");
  assertEquals(readChatAttachments(body, "generate_plan"), { kind: "bad", error: "mode" });
});

Deno.test("a photo and a PDF are read; the claimed type must match the bytes", () => {
  const ok = readChatAttachments({
    attachments: [
      { type: "image", media_type: "image/png", data: PNG },
      { type: "pdf", media_type: "application/pdf", data: PDF, name: "bloodwork.pdf" },
    ],
  }, "chat");
  assertEquals(ok.kind, "files");
  if (ok.kind === "files") {
    assertEquals(ok.files.map((f) => f.type), ["image", "pdf"]);
    assertEquals((ok.files[1] as { name?: string }).name, "bloodwork.pdf");
  }
  // A PNG called a JPEG, a JPEG called a PDF.
  assertEquals(readChatAttachments({ attachments: [{ type: "image", media_type: "image/jpeg", data: PNG }] }, "chat"), { kind: "bad", error: "type" });
  assertEquals(readChatAttachments({ attachments: [{ type: "pdf", media_type: "application/pdf", data: JPEG }] }, "chat"), { kind: "bad", error: "type" });
  // Not base64.
  assertEquals(readChatAttachments({ attachments: [{ type: "image", media_type: "image/jpeg", data: "!!!!" + JPEG }] }, "chat"), { kind: "bad", error: "data" });
});

Deno.test("count and size caps", () => {
  const one = { type: "image", media_type: "image/jpeg", data: JPEG };
  const many = new Array(CHAT_ATTACH_MAX_FILES + 1).fill(one);
  assertEquals(readChatAttachments({ attachments: many }, "chat"), { kind: "bad", error: "too_many" });
  // One file over the total cap.
  const big = "/9j/" + "A".repeat(Math.ceil((CHAT_ATTACH_MAX_TOTAL_BYTES + 10) * 4 / 3 / 4) * 4 - 4);
  assertEquals(readChatAttachments({ attachments: [{ type: "image", media_type: "image/jpeg", data: big }] }, "chat"), { kind: "bad", error: "too_large" });
});

Deno.test("blocks go on the LAST user turn only, before its words", () => {
  const gate = readChatAttachments({
    attachments: [
      { type: "image", media_type: "image/jpeg", data: JPEG },
      { type: "pdf", media_type: "application/pdf", data: PDF, name: "plan.pdf" },
    ],
  }, "chat");
  assert(gate.kind === "files");
  const out = withAttachments([
    { role: "user", content: "earlier" },
    { role: "assistant", content: "ok" },
    { role: "user", content: "what is this?" },
  ], gate.files);
  assertEquals(out[0].content, "earlier");
  assertEquals(out[1].content, "ok");
  const blocks = out[2].content as Array<Record<string, unknown>>;
  assertEquals(blocks.map((b) => b.type), ["image", "document", "text"]);
  assertEquals((blocks[1] as { title?: string }).title, "plan.pdf");
  assertEquals((blocks[2] as { text: string }).text, "what is this?");
});

Deno.test("a file sent with no words still gets words for the model", () => {
  const gate = readChatAttachments({ attachments: [{ type: "image", media_type: "image/jpeg", data: JPEG }] }, "chat");
  assert(gate.kind === "files");
  const out = withAttachments([{ role: "user", content: "" }], gate.files);
  const blocks = out[0].content as Array<{ type: string; text?: string }>;
  assert(blocks[1].text && blocks[1].text.length > 0);
});

Deno.test("the trace never holds the file", () => {
  const gate = readChatAttachments({ attachments: [{ type: "image", media_type: "image/jpeg", data: JPEG }] }, "chat");
  assert(gate.kind === "files");
  const view = JSON.stringify(attachmentTraceView(gate.files));
  assert(!view.includes(JPEG), view);
});
