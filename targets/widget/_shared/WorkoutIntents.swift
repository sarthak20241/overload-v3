import ActivityKit
import AppIntents
import Foundation
import UIKit

// The buttons on the live workout card. iOS runs perform() in the app's process,
// also when the app is in the background or was closed.
//
// A press does two things. It changes the card at once, so the tap feels
// instant. Then it hands the action to the app (modules/glance -> the workout
// code in JavaScript), which logs the set and sends the true card back.

/// All presses go through here one by one. iOS runs fast taps at the same time, and
/// then "-" "-" "check" could log the number from before the two taps.
@available(iOS 17.0, *)
actor GlanceLine {
  static let shared = GlanceLine()
  typealias State = WorkoutActivityAttributes.ContentState

  /// The card after the last press. The card itself can still show the one before.
  private var newest: State?
  private var waiting = 0
  private var loggedAt = Date.distantPast

  /// `change` edits the card and gives the value for the app; nil: this press says nothing now.
  func press(_ kind: String, sessionId: String, setKey: String = "", change: (inout State) -> Int?) async {
    guard let card = Activity<WorkoutActivityAttributes>.activities.first(where: { $0.attributes.sessionId == sessionId }) else { return }
    var state = newest ?? card.content.state
    // The next set's check mark stands where this one was: a double tap must not log that too.
    if kind == "log", Date().timeIntervalSince(loggedAt) < 3 { return }
    guard let value = change(&state) else { return }
    if kind == "log" { loggedAt = Date() }

    // Saved before the card changes: the app then sees that a press waits, and does
    // not draw an older number over it. One key for each press: one shared list would
    // lose a press when the app takes the last one off at the same moment.
    let id = UUID().uuidString
    let ack = AckWait(id: id)
    GlanceStore.defaults?.set([
      "id": id, "kind": kind, "sessionId": sessionId, "setKey": setKey, "value": value,
      "at": Date().timeIntervalSince1970,
    ] as [String: Any], forKey: GlanceStore.actionKey + id)
    newest = state
    waiting += 1

    let stale = state.phase == "rest" ? state.restEnd.map { Date(timeIntervalSince1970: $0) } : nil
    await card.update(ActivityContent(state: state, staleDate: stale))

    #if !WIDGET_HARNESS
    NotificationCenter.default.post(name: GlanceStore.actionNote, object: nil)
    // A closed app must first start its JavaScript: give it time, then let go.
    // The press stays saved, so a later start still handles it.
    await ack.finish(within: 12)
    #endif
    waiting -= 1
    if waiting == 0 { newest = nil }
  }
}

/// Ends when the app says the action is done, or when the time is up.
private final class AckWait: @unchecked Sendable {
  private let lock = NSLock()
  private var done = false
  private var waiter: CheckedContinuation<Void, Never>?
  private var observer: NSObjectProtocol?

  init(id: String) {
    observer = NotificationCenter.default.addObserver(forName: GlanceStore.ackNote, object: nil, queue: nil) { [weak self] note in
      if note.userInfo?["id"] as? String == id { self?.open() }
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

@available(iOS 17.0, *)
struct LogSetIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Log this set"
  static var isDiscoverable = false

  @Parameter(title: "Workout") var sessionId: String
  @Parameter(title: "Set") var setKey: String

  init() {}
  init(sessionId: String, setKey: String) {
    self.sessionId = sessionId
    self.setKey = setKey
  }

  func perform() async throws -> some IntentResult {
    await GlanceLine.shared.press("log", sessionId: sessionId, setKey: setKey) { state in
      // A second tap on the same set: the card has already moved on.
      guard state.setKey == setKey else { return nil }
      let reps = state.reps
      if let after = afterLog(setKey) { state = after }
      return reps
    }
    return .result()
  }

  /// The app wrote the next card ahead of time; only the rest clock starts now.
  private func afterLog(_ key: String) -> WorkoutActivityAttributes.ContentState? {
    guard let saved = GlanceStore.defaults?.string(forKey: GlanceStore.afterLogKey)?.data(using: .utf8),
          let box = try? JSONDecoder().decode(AfterLog.self, from: saved), box.forKey == key else { return nil }
    var state = box.state
    if box.restSeconds > 0 {
      let now = Date().timeIntervalSince1970
      state.restStart = now
      state.restEnd = now + box.restSeconds
    }
    return state
  }

  private struct AfterLog: Decodable {
    var forKey: String
    var restSeconds: Double
    var state: WorkoutActivityAttributes.ContentState
  }
}

@available(iOS 17.0, *)
struct AdjustRepsIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Change reps"
  static var isDiscoverable = false

  @Parameter(title: "Workout") var sessionId: String
  @Parameter(title: "Set") var setKey: String
  @Parameter(title: "Change") var by: Int

  init() {}
  init(sessionId: String, setKey: String, by: Int) {
    self.sessionId = sessionId
    self.setKey = setKey
    self.by = by
  }

  func perform() async throws -> some IntentResult {
    await GlanceLine.shared.press("reps", sessionId: sessionId, setKey: setKey) { state in
      guard state.setKey == setKey else { return nil }
      state.reps = min(999, max(1, state.reps + by))
      return state.reps
    }
    return .result()
  }
}

@available(iOS 17.0, *)
struct MoreRestIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Rest longer"
  static var isDiscoverable = false

  @Parameter(title: "Workout") var sessionId: String
  @Parameter(title: "Seconds") var add: Int

  init() {}
  init(sessionId: String, add: Int) {
    self.sessionId = sessionId
    self.add = add
  }

  func perform() async throws -> some IntentResult {
    await GlanceLine.shared.press("restAdd", sessionId: sessionId) { state in
      guard state.phase == "rest" else { return nil }
      state.restEnd = max(state.restEnd ?? 0, Date().timeIntervalSince1970) + Double(add)
      return add
    }
    return .result()
  }
}

@available(iOS 17.0, *)
struct NextExerciseIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Start the next exercise"
  static var isDiscoverable = false

  @Parameter(title: "Workout") var sessionId: String
  @Parameter(title: "Set") var setKey: String

  init() {}
  init(sessionId: String, setKey: String) {
    self.sessionId = sessionId
    self.setKey = setKey
  }

  func perform() async throws -> some IntentResult {
    await GlanceLine.shared.press("next", sessionId: sessionId, setKey: setKey) { $0.setKey == setKey ? 0 : nil }
    return .result()
  }
}
