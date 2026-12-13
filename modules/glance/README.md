# Glance: the phone widgets and the live workout card

The app's words and numbers come from TypeScript (`lib/widgetData.ts`, `lib/workoutGlance.ts`, `lib/glance.ts`), for both phones. This module only shows them. A change here needs a store build, not an OTA.

- iPhone: `ios/` here, and the SwiftUI code in `targets/widget`.
- Android: all of it is in `android/` here.

## Android

| File | What it does |
|---|---|
| `GlanceModule.kt` | The same functions as `ios/GlanceModule.swift`, plus `setRestNote`, `canPin` and `pin` |
| `Store.kt` | One preferences file that the app, the widgets and the card share. Same names as `GlanceStore` in Swift |
| `WidgetArt.kt` | Draws a widget as one picture, to the measures of the SwiftUI code. Colours: `Palette.kt`, a copy of `targets/widget/Theme.swift`. Change both |
| `Widgets.kt` | The five widgets, when they are drawn again, and the system's "add" window |
| `LiveCard.kt` | The workout notification. A Live Update on Android 16 and later |
| `PressReceiver.kt`, `PressJob.kt`, `JsRunner.kt` | A button press, also with the app closed. Android gives a tap 10 seconds; the job goes on from there |
| `FoodVoiceService.kt` | The widget's mic |

- A press changes the card or widget at once and is saved. Then `JsRunner` starts the app's code with no screen: `index.js` registers the task `OverloadGlance`, and `lib/glanceTask.ts` does what waits. With the screens alive, `WorkoutGlance` and `FoodGlance` do it (`lib/glanceHosts.ts`). Else `lib/workoutAlone.ts` and `lib/foodPresses.ts` do it on the saved workout and the saved sign-in.
- A button names the set it is for (`setKey`), so a late or double tap logs once. After a log, the next one is ignored for 3 seconds.
- Android may ring an alarm late. `LiveCard.schedule` sets a chain of alarms, so the last one before the end of a rest is on time, with no "exact alarm" permission.
- The words of "Rest is over" come from the app (`card.restNote`), because only the module can ring with the app closed.
- A widget cannot show a text box or a camera, so the camera button opens the app. A tap on a widget may start a microphone service with the app closed (it is on Android's list of exemptions). Without the mic permission the button opens `/nutrition?focus=mic`.
- The card needs the notification permission (Android 13+). The app asks for it in its own places, never here.
- A tap with the app closed must open its own screen, once: `plugins/withFreshLinks.js` puts that into `MainActivity.kt` at `expo prebuild`.
- Pictures for the widget list: `res/drawable-nodpi/glance_preview_*.webp`. Make them again after a design change.
- Play Console, App content, must declare the microphone service type, with a video, before a build with it goes out.

Tests: `lib/workoutAlone.test.ts`, `lib/foodPresses.test.ts`, `lib/glanceAttributes.test.ts` (Android and iPhone stay the same), `lib/widgetGuide.test.ts`, `lib/freshLinks.test.ts`, `lib/appPermissions.test.ts`. The command is the first line of each file.
