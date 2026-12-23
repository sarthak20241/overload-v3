// Run: deno test --allow-all lib/photoMeasures.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { measurementLog, type MeasurementDayOut, type MeasurementRow } from "./bodyLog.ts";
import { boxText, dayTape, readTape, saveTape, tapeChanges } from "./photoMeasures.ts";

const D = (id: string, sites: Partial<MeasurementDayOut>): MeasurementDayOut => ({ id, date: id, ...sites });

// The real log, on a store and a database that live in memory.
function realLog(rows: MeasurementRow[]) {
  const kv = new Map<string, string>();
  const log = measurementLog({
    userId: "u", unit: "cm",
    store: { getItem: (k) => Promise.resolve(kv.get(k) ?? null), setItem: (k, v) => { kv.set(k, v); return Promise.resolve(); } },
    legacy: { load: () => Promise.resolve([]), clear: () => Promise.resolve() },
    db: {
      upsert: (add) => {
        for (const r of add) {
          rows = rows.filter((x) => !(x.measured_on === r.day && x.site === r.site));
          rows.push({ measured_on: r.day, site: r.site, value_cm: r.cm });
        }
        return Promise.resolve();
      },
      deleteDay: (day, keep) => { rows = rows.filter((x) => x.measured_on !== day || keep?.includes(x.site)); return Promise.resolve(); },
      loadRows: () => Promise.resolve(rows),
    },
  });
  return log;
}

Deno.test("a box shows what was typed, else that day's logged value, in the unit on screen", () => {
  assertEquals(boxText({}, { waist: 80 }, "waist", "cm"), "80");
  assertEquals(boxText({}, { waist: 80 }, "waist", "in"), "31.5");
  assertEquals(boxText({}, {}, "waist", "cm"), "");
  assertEquals(boxText({ waist: { text: "81,", unit: "cm" } }, { waist: 80 }, "waist", "cm"), "81,");
  assertEquals(boxText({ waist: { text: "80", unit: "cm" } }, {}, "waist", "in"), "31.5");
  assertEquals(boxText({ waist: { text: "", unit: "cm" } }, { waist: 80 }, "waist", "cm"), "");
});

Deno.test("typed boxes are read as cm; an empty one is a delete; an impossible one is refused", () => {
  assertEquals(readTape({ waist: { text: "80,5", unit: "cm" }, chest: { text: "40", unit: "in" }, hips: { text: " ", unit: "cm" } }),
    { edit: { waist: 80.5, chest: 101.6, hips: null }, bad: false });
  assertEquals(readTape({ waist: { text: "8000", unit: "cm" } }).bad, true);
  assertEquals(readTape({ waist: { text: "abc", unit: "cm" } }).bad, true);
});

Deno.test("saving adds to the day, and an emptied box goes while the day's other sites stay", async () => {
  const log = realLog([
    { measured_on: "2026-12-01", site: "waist", value_cm: 82 },
    { measured_on: "2026-12-01", site: "neck", value_cm: 38 },
    { measured_on: "2026-11-01", site: "waist", value_cm: 85 },
  ]);
  let days = await log.load();
  await saveTape(log, dayTape(days, "2026-12-01"), "2026-12-01", { chest: 100 });
  days = await log.load();
  assertEquals(dayTape(days, "2026-12-01"), { chest: 100, neck: 38, waist: 82 });
  await saveTape(log, dayTape(days, "2026-12-01"), "2026-12-01", { waist: null, hips: 95 });
  days = await log.load();
  assertEquals(dayTape(days, "2026-12-01"), { chest: 100, neck: 38, hips: 95 });
  assertEquals(dayTape(days, "2026-11-01"), { waist: 85 });
  assertEquals(await saveTape(log, {}, "2026-12-05", { waist: null }), null);
  await saveTape(log, dayTape(days, "2026-11-01"), "2026-11-01", { waist: null });
  assertEquals(dayTape(await log.load(), "2026-11-01"), {});
});

Deno.test("two photos show only sites logged near both days, never one log for both", () => {
  const log = [D("2026-12-20", { waist: 78, chest: 101 }), D("2026-12-01", { hips: 95 }), D("2026-10-02", { waist: 82, hips: 97 }), D("2026-08-01", { chest: 99 })];
  assertEquals(tapeChanges(log, "2026-10-01", "2026-12-20").map((c) => [c.label, c.from, c.to]), [["Waist", 82, 78]]);
  assertEquals(tapeChanges(log, "2026-12-18", "2026-12-20"), []);
});
