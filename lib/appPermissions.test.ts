// The app never asks for the photo library. Drona Eyes films live with the
// camera (VisionCamera), and a meal photo from the gallery comes through the
// phone's own picker, which hands over only the one photo the user chose and
// needs no permission. Both stores flag a permission no screen uses, so the
// library prompt and the storage permissions stay pinned out.
//
// Run: deno test --allow-all lib/appPermissions.test.ts

import { assert, assertEquals } from "jsr:@std/assert@1";

const root = new URL("../", import.meta.url);
const appJson = JSON.parse(await Deno.readTextFile(new URL("app.json", root)));
const pkg = JSON.parse(await Deno.readTextFile(new URL("package.json", root)));
const expo = appJson.expo;

const pluginNames: string[] = (expo.plugins ?? []).map((p: unknown) =>
  Array.isArray(p) ? String(p[0]) : String(p)
);

// The meal-photo camera screen can pick ONE photo with the phone's own picker
// (expo-image-picker: PHPicker on iOS, the Photo Picker on Android). Neither
// needs a permission, so the package is in but its config plugin stays OUT:
// the plugin writes a photo-library prompt into Info.plist, and with its
// options set to false it BLOCKS the camera and mic that form check, meal
// photos and voice need.
Deno.test("the photo picker is installed without its config plugin", () => {
  assert(typeof pkg.dependencies?.["expo-image-picker"] === "string", "expo-image-picker is not installed");
  assert(!pluginNames.includes("expo-image-picker"), "expo-image-picker plugin is in app.json");
});

Deno.test("Android: the camera and mic are never blocked", () => {
  const blocked: string[] = expo.android?.blockedPermissions ?? [];
  assert(!blocked.includes("android.permission.CAMERA"), "CAMERA is blocked");
  assert(!blocked.includes("android.permission.RECORD_AUDIO"), "RECORD_AUDIO is blocked");
});

Deno.test("iOS: no photo-library usage strings", () => {
  const plist = expo.ios?.infoPlist ?? {};
  assertEquals(plist.NSPhotoLibraryUsageDescription, undefined);
  assertEquals(plist.NSPhotoLibraryAddUsageDescription, undefined);
});

Deno.test("Android: no media or storage read permissions", () => {
  const perms: string[] = expo.android?.permissions ?? [];
  for (const p of [
    "android.permission.READ_EXTERNAL_STORAGE",
    "android.permission.WRITE_EXTERNAL_STORAGE",
    "android.permission.READ_MEDIA_IMAGES",
    "android.permission.READ_MEDIA_VIDEO",
  ]) {
    assert(!perms.includes(p), `${p} is requested`);
  }
});

// expo-file-system's config plugin adds READ/WRITE_EXTERNAL_STORAGE on its own.
// The app only writes its own folders (Paths.document, Paths.cache), which need
// no permission, so both are blocked rather than merely left out of the list.
Deno.test("Android: storage permissions are blocked", () => {
  const blocked: string[] = expo.android?.blockedPermissions ?? [];
  assert(blocked.includes("android.permission.READ_EXTERNAL_STORAGE"), "READ_EXTERNAL_STORAGE not blocked");
  assert(blocked.includes("android.permission.WRITE_EXTERNAL_STORAGE"), "WRITE_EXTERNAL_STORAGE not blocked");
});

// Photo food logging (lib/foodPhoto.ts) sends meal photos to Drona, so the
// camera prompt must say so and must not promise that nothing is uploaded.
// A gallery pick uses the phone's own picker, which needs no prompt (above).
Deno.test("the camera prompt covers meal photos and does not promise nothing leaves the phone", () => {
  const s = String(expo.ios?.infoPlist?.NSCameraUsageDescription ?? "");
  assert(/meal/i.test(s), "the prompt names meal photos");
  assert(/form/i.test(s), "the prompt still names the form check");
  assert(!/everything is analysed on your phone/i.test(s), "no blanket on-device promise");
  assert(/meal photos are sent/i.test(s), "the prompt says meal photos are sent");
});

Deno.test("the camera prompt Drona Eyes needs is still there", () => {
  assert(String(expo.ios?.infoPlist?.NSCameraUsageDescription ?? "").length > 0);
  assert((expo.android?.permissions ?? []).includes("android.permission.CAMERA"));
});

// Voice input (food box, Drona chat) records with expo-audio. Its plugin adds
// the iOS mic string and Android RECORD_AUDIO from these options, and the
// app's own NSMicrophoneUsageDescription must say what the audio is for.
// Without the iOS string, the app is ended the moment it asks for the mic.
Deno.test("voice: the microphone is declared on both platforms, with an honest iOS string", () => {
  const audio = (expo.plugins ?? []).find((p: unknown) => Array.isArray(p) && p[0] === "expo-audio");
  assert(audio, "expo-audio plugin is missing");
  const opts = (audio as [string, Record<string, unknown>])[1] ?? {};
  assertEquals(opts.recordAudioAndroid, true);
  assert(typeof opts.microphonePermission === "string" && opts.microphonePermission.length > 0, "expo-audio microphonePermission is off");
  const plist = String(expo.ios?.infoPlist?.NSMicrophoneUsageDescription ?? "");
  assertEquals(plist, opts.microphonePermission, "two different mic strings would race in Info.plist");
  // Says when it listens, what for, and what happens to the audio.
  assert(/food/i.test(plist) && /Drona/.test(plist), "the string must name the food log and Drona");
  assert(/not keep|n't keep/i.test(plist), "the string must say the recording is not kept");
  assert(/\bAI\b/.test(plist), "the string must say a Drona question's words go to an AI service");
  assert(!plist.includes("—"), "no em dashes");
  assert((expo.android?.permissions ?? []).includes("android.permission.RECORD_AUDIO"));
  assert(!(expo.android?.blockedPermissions ?? []).includes("android.permission.RECORD_AUDIO"), "RECORD_AUDIO is still blocked");
});

// Android: one service of ours may record with the app closed, the widget's mic
// (modules/glance FoodVoiceService.kt). It shows a notification and stops by itself.
Deno.test("voice: on Android only the widget's mic has a background service, and it always ends", async () => {
  const blocked: string[] = expo.android?.blockedPermissions ?? [];
  assert(!blocked.includes("android.permission.FOREGROUND_SERVICE"), "the widget's mic needs it");
  assert(blocked.includes("android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK"));
  const dir = new URL("modules/glance/android/src/main/", root);
  const manifest = await Deno.readTextFile(new URL("AndroidManifest.xml", dir));
  assert(/FoodVoiceService" android:exported="false" android:foregroundServiceType="microphone/.test(manifest));
  const kotlin = await Deno.readTextFile(new URL("java/com/overload/glance/FoodVoiceService.kt", dir));
  assert(/total >= LONGEST\) return stop\(\)/.test(kotlin) && /LONGEST = 60\.0/.test(kotlin), "the mic has an end");
});

// iOS gives the "audio" background mode for the whole app. One thing may use it:
// the mic on the iPhone widget, which a person taps with the app closed
// (targets/widget/_shared/FoodIntents.swift). It shows a live card while it listens
// and stops by itself. The mic inside the app stops when the app leaves the screen.
Deno.test("voice: only the widget's mic may record in the background, and it always ends", async () => {
  const modes: string[] = expo.ios?.infoPlist?.UIBackgroundModes ?? [];
  assertEquals(modes, ["audio"]);
  const audio = (expo.plugins ?? []).find((p: unknown) => Array.isArray(p) && p[0] === "expo-audio") as [string, Record<string, unknown>];
  assert(!audio[1].enableBackgroundRecording, "the in-app mic must not record in the background");
  for (const dir of ["app", "components", "hooks", "lib"]) {
    for await (const path of sources(new URL(`${dir}/`, root))) {
      assert(!/(allowsBackgroundRecording|shouldPlayInBackground)\s*:\s*true/.test(await Deno.readTextFile(path)), `${path} keeps audio on in the background`);
    }
  }
  const swift = await Deno.readTextFile(new URL("targets/widget/_shared/FoodIntents.swift", root));
  assert(/struct TalkFoodIntent: AudioRecordingIntent/.test(swift));
  assert(/total >= longest \{ return await stop\(\) \}/.test(swift), "the widget's mic has an end");
  assert(/longest = 60\.0/.test(swift));
});

async function* sources(dir: URL): AsyncGenerator<URL> {
  for await (const e of Deno.readDir(dir)) {
    if (e.isDirectory) yield* sources(new URL(`${e.name}/`, dir));
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) yield new URL(e.name, dir);
  }
}

// Live words (lib/liveWords.ts): iOS ends the app when speech recognition is
// asked for with no string, and the string must not promise "on your phone
// only": where the language is not installed, Apple's service does it.
Deno.test("live words: speech recognition is declared, and the string is true", () => {
  const speech = (expo.plugins ?? []).find((p: unknown) => Array.isArray(p) && p[0] === "expo-speech-recognition");
  assert(speech, "expo-speech-recognition plugin is missing");
  const opts = (speech as [string, Record<string, unknown>])[1] ?? {};
  const s = String(opts.speechRecognitionPermission ?? "");
  assert(/while you talk/i.test(s) && /food/i.test(s) && /Drona/.test(s), "the string must say when and what for");
  assert(/Apple/.test(s), "the string must name Apple's service");
  assert(!s.includes("—"), "no em dashes");
  // Its own mic string would replace the one above with another.
  assertEquals(opts.microphonePermission, undefined);
});

// Owner rule: a permission prompt is 2 or 3 short lines, never a paragraph.
Deno.test("iOS permission prompts are short", () => {
  const found: [string, string][] = [];
  const walk = (o: unknown) => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && /UsageDescription$|Permission$/.test(k)) found.push([k, v]);
      else walk(v);
    }
  };
  walk(expo);
  assert(found.length >= 6, "the prompts were not found");
  for (const [k, v] of found) assert(v.length <= 120, `${k} is ${v.length} letters`);
});
