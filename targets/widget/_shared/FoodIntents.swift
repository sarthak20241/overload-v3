import ActivityKit
import AppIntents
import AVFAudio
import Foundation
import WidgetKit

// The food buttons on the widgets: say it, undo. iOS runs perform()
// in the app's process, also when the app was closed.
//
// A press works like one on the workout card (WorkoutIntents.swift): it changes the
// widget at once, is saved, and JavaScript (components/nutrition/FoodGlance.tsx)
// writes the diary and sends the true numbers back.

// MARK: - What the widget shows between the tap and the diary

enum FoodBox {
  /// Changes the JSON the widgets read (lib/widgetData.ts writes it). One at a time: iOS can
  /// run two fast taps at once, and the app writes too (GlanceModule mergeWidgets). That code
  /// can not see this one, so both lock on the one object they share.
  static func edit(_ change: (inout [String: Any]) -> Void) {
    objc_sync_enter(WidgetCenter.shared)
    defer { objc_sync_exit(WidgetCenter.shared) }
    guard let defaults = GlanceStore.defaults else { return }
    var box = read(defaults.string(forKey: GlanceStore.widgetsKey)) ?? [:]
    change(&box)
    guard let data = try? JSONSerialization.data(withJSONObject: box), let text = String(data: data, encoding: .utf8) else { return }
    defaults.set(text, forKey: GlanceStore.widgetsKey)
    WidgetCenter.shared.reloadAllTimelines()
  }

  static func read(_ json: String?) -> [String: Any]? {
    guard let data = json?.data(using: .utf8) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  }

  static func write(_ value: [String: Any]) -> String? {
    (try? JSONSerialization.data(withJSONObject: value)).flatMap { String(data: $0, encoding: .utf8) }
  }

  static var theme: String { (read(GlanceStore.defaults?.string(forKey: GlanceStore.widgetsKey))?["theme"] as? String) ?? "dark" }

  static func number(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }

  /// Takes a food off today's numbers.
  static func takeOff(_ food: [String: Any], in box: inout [String: Any]) {
    guard var fuel = box["fuel"] as? [String: Any] else { return }
    let today = isoDay(.now)
    // The saved numbers can be from a day before: a new day starts at zero.
    let old = fuel["day"] as? String == today ? fuel["eaten"] as? [String: Any] ?? [:] : [:]
    var eaten: [String: Any] = [:]
    for part in ["kcal", "protein", "carb", "fat"] { eaten[part] = max(0, number(old[part]) - number(food[part])) }
    fuel["eaten"] = eaten
    fuel["day"] = today
    box["fuel"] = fuel
  }

  /// A short message in the widget. It leaves by itself.
  static func note(_ kind: String, _ text: String, _ sub: String, undo: String? = nil, seconds: Double = 60) -> [String: Any] {
    var note: [String: Any] = ["kind": kind, "text": text, "sub": sub, "until": Date().timeIntervalSince1970 + seconds]
    if let undo { note["undo"] = undo }
    return note
  }

  static func isoDay(_ date: Date) -> String {
    let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }
}

// MARK: - Handing a press to the app

enum FoodPress {
  /// Saves the press and tells the app. Returns when the app has it (GlanceModule
  /// then holds background time). A closed app must first start: up to 12 seconds.
  static func send(_ kind: String, id: String, payload: String) async {
    let taken = Waiter(id: id)
    leave(kind, id: id, payload: payload)
    await taken.finish(within: 12)
  }

  /// Saves the press and does not wait: a closed app reads it when it next runs.
  static func leave(_ kind: String, id: String = UUID().uuidString.lowercased(), payload: String) {
    GlanceStore.defaults?.set([
      "id": id, "kind": kind, "payload": payload, "at": Date().timeIntervalSince1970,
    ] as [String: Any], forKey: GlanceStore.foodKey + id)
    NotificationCenter.default.post(name: GlanceStore.foodNote, object: nil)
  }

  private final class Waiter: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false
    private var waiter: CheckedContinuation<Void, Never>?
    private var observer: NSObjectProtocol?

    init(id: String) {
      observer = NotificationCenter.default.addObserver(forName: GlanceStore.foodTakenNote, object: nil, queue: nil) { [weak self] note in
        if (note.userInfo?["ids"] as? [String])?.contains(id) == true { self?.open() }
      }
    }

    func finish(within seconds: Double) async {
      DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { [weak self] in self?.open() }
      await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
        lock.lock()
        if done { lock.unlock(); c.resume(); return }
        waiter = c
        lock.unlock()
      }
      if let observer { NotificationCenter.default.removeObserver(observer) }
    }

    private func open() {
      lock.lock()
      let c = waiter
      waiter = nil
      done = true
      lock.unlock()
      c?.resume()
    }
  }
}

// MARK: - Undo

@available(iOS 17.0, *)
struct UndoFoodIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Take the last food off"
  static var isDiscoverable = false

  @Parameter(title: "Food") var undo: String

  init() {}
  init(undo: String) { self.undo = undo }

  func perform() async throws -> some IntentResult {
    var mine = false
    FoodBox.edit { box in
      guard (box["note"] as? [String: Any])?["undo"] as? String == undo, let item = FoodBox.read(undo) else { return }
      mine = true
      box["note"] = nil
      FoodBox.takeOff(item, in: &box)
    }
    if mine { await FoodPress.send("undo", id: UUID().uuidString.lowercased(), payload: undo) }
    return .result()
  }
}

// MARK: - Say it

/// The small card iOS shows while the widget listens. iOS asks for one: without it,
/// a recording that started outside the app is stopped.
@available(iOS 17.0, *)
struct FoodVoiceAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// "listening", "thinking", "added", "ask", "failed"
    var phase: String
    var text: String
    var sub: String
    var theme: String
    var startedAt: Double
  }
}

@available(iOS 18.0, *)
struct TalkFoodIntent: AudioRecordingIntent, LiveActivityIntent {
  static var title: LocalizedStringResource = "Say what you ate"
  static var isDiscoverable = false

  /// The button said "Stop" (or "One moment") when it was tapped. iOS can draw the widget
  /// late, so such a tap may come when the mic is off again: it must never start it.
  @Parameter(title: "Stop") var stop: Bool

  init() { stop = false }
  init(stop: Bool) { self.stop = stop }

  /// Returns when the food is in (or it failed), not when the mic starts. iOS redraws a
  /// widget for sure only when a button's perform() returns. A redraw the app asks for
  /// later, from the background, comes when iOS likes: the widget then stayed on
  /// "Listening" with the food long in the diary.
  func perform() async throws -> some IntentResult {
    await FoodVoice.shared.tap(stop: stop)
    await FoodVoice.shared.settled(within: 25)
    return .result()
  }
}

/// Listens from the widget's mic: one tap starts, and it stops by itself when the
/// person stops talking (MicEnd.swift) or on a second tap.
@available(iOS 18.0, *)
@MainActor
final class FoodVoice {
  static let shared = FoodVoice()

  private let step = 0.1
  private let longest = 60.0
  /// After this the widget stops waiting for the app.
  private let thinkingLimit = 50.0

  private var recorder: AVAudioRecorder?
  private var card: Activity<FoodVoiceAttributes>?
  private var startedAt = 0.0
  private var ear = MicEnd()
  private var turn = 0
  private var starting = false
  /// The last clip was settled at this time. A second tap meant for "Stop" can land just after.
  private var settledAt = 0.0
  private var waiting: [UUID: CheckedContinuation<Void, Never>] = [:]
  /// The mic shares the sound with other apps (their music gets quiet). It must: from the
  /// background, iOS refuses a mic that stops other sound (.record, or no .mixWithOthers)
  /// with error 560557684. The simulator allows both, so only a real iPhone shows this.
  /// A2DP keeps their music in their headphones.
  private static let sharing: AVAudioSession.CategoryOptions = [.mixWithOthers, .duckOthers, .allowBluetoothA2DP]
  /// The app's own sound settings, put back when the mic is done.
  private var before: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

  private init() {
    NotificationCenter.default.addObserver(forName: GlanceStore.foodDoneNote, object: nil, queue: .main) { note in
      let said = { (key: String) in note.userInfo?[key] as? String ?? "" }
      let (kind, text, sub) = (said("kind"), said("text"), said("sub"))
      Task { @MainActor in await FoodVoice.shared.finish(kind, text, sub) }
    }
  }

  func tap(stop wantsStop: Bool) async {
    if recorder != nil { return await stop() }
    // Not while the last clip is still with the app, and not on a late "Stop".
    if wantsStop || starting || GlanceStore.voicePhase == "thinking" { return }
    if Date().timeIntervalSince1970 - settledAt < 1.5 { return }
    starting = true
    await start()
    starting = false
  }

  /// Waits until the widget's last message of this clip is written. Not for ever: iOS ends
  /// a button that runs long. The widget then shows where it stands, and goes on as before.
  func settled(within seconds: Double) async {
    guard recorder != nil || starting || GlanceStore.voicePhase != nil else { return }
    let id = UUID()
    Task { @MainActor in
      try? await Task.sleep(for: .seconds(seconds))
      waiting.removeValue(forKey: id)?.resume()
    }
    await withCheckedContinuation { waiting[id] = $0 }
  }

  private func start() async {
    guard AVAudioApplication.shared.recordPermission == .granted, ActivityAuthorizationInfo().areActivitiesEnabled else {
      GlanceStore.defaults?.set(false, forKey: GlanceStore.micKey) // The button now opens the app, which asks.
      return say("failed", "The mic is off", "Tap to turn it on")
    }
    turn += 1
    startedAt = Date().timeIntervalSince1970
    ear = MicEnd()
    for old in Activity<FoodVoiceAttributes>.activities { await old.end(nil, dismissalPolicy: .immediate) }
    dropOldClips()
    var step = "card"
    do {
      card = try Activity.request(attributes: FoodVoiceAttributes(), content: content("listening", "Listening", "Say what you ate"))
      let session = AVAudioSession.sharedInstance()
      if !ours(session) { before = (session.category, session.mode, session.categoryOptions) }
      // iOS can refuse a mic that was on a moment ago, so it gets two more tries.
      for attempt in 1...3 {
        do {
          step = "category"
          try session.setCategory(.playAndRecord, mode: .default, options: Self.sharing)
          step = "session"
          try session.setActive(true)
          step = "recorder"
          recorder = try record()
          break
        } catch {
          if attempt == 3 { throw error }
          try? await Task.sleep(for: .milliseconds(300))
        }
      }
    } catch {
      NSLog("[food voice] the mic did not start: %@", String(describing: error))
      FoodPress.leave("fault", payload: FoodBox.write([
        "step": step, "code": (error as NSError).code, "domain": (error as NSError).domain,
        "otherAudio": AVAudioSession.sharedInstance().isOtherAudioPlaying,
      ]) ?? "{}")
      release()
      await end()
      return say("mic", "The mic did not start", "Tap to say it in the app")
    }
    phase("listening")
    listen(turn)
  }

  private func record() throws -> AVAudioRecorder {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("food-\(UUID().uuidString).m4a")
    // The same clip as the app's own mic (lib/voiceInput.ts VOICE_RECORDING).
    let recorder = try AVAudioRecorder(url: file, settings: [
      AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32_000,
    ])
    recorder.isMeteringEnabled = true
    guard recorder.record() else {
      try? FileManager.default.removeItem(at: file)
      throw CocoaError(.featureUnsupported)
    }
    return recorder
  }

  /// The app deletes each clip it gets. One is left only when iOS ended the app while it listened.
  private func dropOldClips() {
    let files = FileManager.default
    let clips = (try? files.contentsOfDirectory(at: files.temporaryDirectory, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
    for clip in clips where clip.lastPathComponent.hasPrefix("food-") && clip.pathExtension == "m4a" {
      let made = (try? clip.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .now
      if made < .now.addingTimeInterval(-600) { try? files.removeItem(at: clip) }
    }
  }

  private func listen(_ mine: Int) {
    Task { @MainActor in
      let began = Date()
      var last = began
      while mine == turn, let recorder {
        try? await Task.sleep(for: .seconds(step))
        guard mine == turn, self.recorder === recorder else { return }
        // A call or another app took the mic.
        guard recorder.isRecording else { return await stop() }
        recorder.updateMeters()
        // The real time since the last reading: a busy phone sleeps longer than asked.
        let now = Date()
        let verdict = ear.step(db: Double(recorder.averagePower(forChannel: 0)), ms: now.timeIntervalSince(last) * 1000)
        last = now
        if verdict != .listening || now.timeIntervalSince(began) >= longest { return await stop() }
      }
    }
  }

  private func stop() async {
    guard let recorder else { return }
    self.recorder = nil
    recorder.stop()
    guard ear.spoke else {
      try? FileManager.default.removeItem(at: recorder.url)
      release()
      await end()
      return say("failed", "I heard nothing", "Tap the mic to try again")
    }
    phase("thinking")
    let mine = turn
    await card?.update(content("thinking", "One moment", "Drona AI writes it down"))
    Task { @MainActor in
      try? await Task.sleep(for: .seconds(thinkingLimit))
      guard mine == turn, GlanceStore.voicePhase == "thinking" else { return }
      say("failed", "This takes long", "Tap to check your food log")
      await end()
    }
    let clip = FoodBox.write(["path": recorder.url.path, "voicedMs": Int(ear.voicedMs)]) ?? ""
    await FoodPress.send("voice", id: UUID().uuidString.lowercased(), payload: clip)
    // Not before the app has the clip: the audio keeps a closed app awake while it starts.
    if self.recorder == nil { release() }
  }

  /// The app's answer. It has already written the widget's own message.
  private func finish(_ kind: String, _ text: String, _ sub: String) async {
    if recorder == nil { done() }
    guard recorder == nil, let card else { return }
    await card.update(content(kind, text, sub))
    try? await Task.sleep(for: .seconds(4))
    if self.card?.id == card.id { await end() }
  }

  private func end() async {
    let old = card
    card = nil
    await old?.end(nil, dismissalPolicy: .immediate)
  }

  private func release() {
    let session = AVAudioSession.sharedInstance()
    // Not our mic any more: the open app plays or records something of its own.
    guard ours(session) else { return }
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
    // Left like this, the app's next sound would come out of the ear speaker.
    if let (category, mode, options) = before { try? session.setCategory(category, mode: mode, options: options) }
    before = nil
  }

  /// Still set the way start() set it. The app's own sound (expo-audio) never asks for A2DP.
  private func ours(_ session: AVAudioSession) -> Bool {
    session.category == .playAndRecord && session.categoryOptions.contains(.allowBluetoothA2DP)
  }

  private func content(_ phase: String, _ text: String, _ sub: String) -> ActivityContent<FoodVoiceAttributes.ContentState> {
    ActivityContent(
      state: .init(phase: phase, text: text, sub: sub, theme: FoodBox.theme, startedAt: startedAt),
      staleDate: Date().addingTimeInterval(longest + thinkingLimit)
    )
  }

  private func phase(_ now: String) {
    GlanceStore.defaults?.set(["phase": now, "at": Date().timeIntervalSince1970] as [String: Any], forKey: GlanceStore.voiceKey)
    FoodBox.edit { $0["note"] = nil }
  }

  private func say(_ kind: String, _ text: String, _ sub: String) {
    GlanceStore.defaults?.removeObject(forKey: GlanceStore.voiceKey)
    FoodBox.edit { $0["note"] = FoodBox.note(kind, text, sub, seconds: 20) }
    done()
  }

  private func done() {
    settledAt = Date().timeIntervalSince1970
    let all = waiting.values
    waiting = [:]
    for one in all { one.resume() }
  }
}
