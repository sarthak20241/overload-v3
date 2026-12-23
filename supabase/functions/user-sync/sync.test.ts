import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { type ClerkUser, type Contact, PAGE, runSync, toContact } from "./sync.ts";

const user = (n: number): ClerkUser => ({
  id: `user_${n}`, first_name: `N${n}`, last_name: null,
  primary_email_address_id: "e", email_addresses: [{ id: "e", email_address: `${n}@x.com` }],
});

Deno.test("the primary email is used, not the first one", () => {
  assertEquals(toContact({
    id: "user_a", first_name: " Asha ", last_name: "Rao", primary_email_address_id: "e2",
    email_addresses: [{ id: "e1", email_address: "old@x.com" }, { id: "e2", email_address: "new@x.com" }],
  }), { id: "user_a", name: "Asha Rao", email: "new@x.com" });
});

Deno.test("no name, one name, no email: blank, never the word null", () => {
  assertEquals(toContact({ id: "a", first_name: null, last_name: null, email_addresses: [] }), { id: "a", name: "", email: "" });
  assertEquals(toContact({ id: "a", first_name: null, last_name: "Rao" }), { id: "a", name: "Rao", email: "" });
});

Deno.test("reads every page and stops on the short one", async () => {
  const all = Array.from({ length: PAGE * 2 + 3 }, (_, i) => user(i));
  const saved: Contact[] = [];
  const offsets: number[] = [];
  const r = await runSync({
    page: (o, l) => (offsets.push(o), Promise.resolve(all.slice(o, o + l))),
    save: (c) => (saved.push(...c), Promise.resolve(c.length)),
  });
  assertEquals(offsets, [0, PAGE, PAGE * 2]);
  assertEquals(saved.length, all.length);
  assertEquals(r, { clerk_users: all.length, changed: all.length });
});

Deno.test("a person with no name and no email is not sent; a failed read is an error", async () => {
  let saves = 0;
  const r = await runSync({ page: () => Promise.resolve([{ id: "a" }]), save: () => (saves++, Promise.resolve(1)) });
  assertEquals([saves, r.changed, r.clerk_users], [0, 0, 1]);
  await assertRejects(() => runSync({ page: () => Promise.reject(new Error("HTTP 500")), save: () => Promise.resolve(0) }), Error, "HTTP 500");
});
