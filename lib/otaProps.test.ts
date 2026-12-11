// Run with: deno test --allow-all lib/otaProps.test.ts
//
// Every PostHog event names the OTA update the phone runs, so a device can be
// checked against the newest `eas update` without asking its owner.

import { assertEquals } from "jsr:@std/assert@1";
import { otaSuperProps, type UpdatesInfo } from "./otaProps.ts";

const OTA: UpdatesInfo = {
  isEnabled: true,
  updateId: "7c99b667-0000-4000-8000-000000000001",
  channel: "production",
  runtimeVersion: "1.0.6",
  createdAt: new Date("2026-12-11T18:37:00.000Z"),
  isEmbeddedLaunch: false,
};

Deno.test("a downloaded OTA sends its id, channel, runtime and publish time", () => {
  assertEquals(otaSuperProps(OTA), {
    ota_enabled: true,
    ota_update_id: "7c99b667-0000-4000-8000-000000000001",
    ota_channel: "production",
    ota_runtime_version: "1.0.6",
    ota_created_at: "2026-12-11T18:37:00.000Z",
    ota_is_embedded: false,
  });
});

Deno.test("the bundle built into the store binary is marked embedded", () => {
  const p = otaSuperProps({ ...OTA, isEmbeddedLaunch: true });
  assertEquals(p.ota_is_embedded, true);
  assertEquals(p.ota_update_id, OTA.updateId);
});

Deno.test("dev builds and Expo Go send only ota_enabled=false", () => {
  assertEquals(otaSuperProps({ ...OTA, isEnabled: false }), { ota_enabled: false });
  assertEquals(otaSuperProps(null), { ota_enabled: false });
  assertEquals(otaSuperProps(undefined), { ota_enabled: false });
});

Deno.test("missing or bad fields are left out, never sent as null", () => {
  assertEquals(
    otaSuperProps({
      isEnabled: true,
      updateId: null,
      channel: "",
      runtimeVersion: undefined,
      createdAt: new Date("not a date"),
      isEmbeddedLaunch: true,
    }),
    { ota_enabled: true, ota_is_embedded: true },
  );
});
