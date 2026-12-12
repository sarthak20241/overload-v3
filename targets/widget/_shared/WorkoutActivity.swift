import ActivityKit
import Foundation

// The live workout card: what it shows, and where its buttons write.
//
// WorkoutActivityAttributes lives twice: here (widget + app target) and in
// modules/glance/ios/WorkoutActivityAttributes.swift (the app's native module,
// which starts and updates the card). ActivityKit pairs them by name, so the two
// must stay the same: lib/glanceAttributes.test.ts compares them.

// BEGIN WorkoutActivityAttributes
@available(iOS 16.1, *)
struct WorkoutActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// "lift" (a set is due), "rest", "next" (this exercise is done), "done" (all are), "paused".
    var phase: String
    var theme: String
    /// Names the set on the card. A button carries it, so a double tap logs once.
    var setKey: String
    var exercise: String
    /// "Set 2 of 4"
    var setLabel: String
    /// "80 kg" (empty: this exercise has no weight)
    var weight: String
    /// Repetitions for the set that is due. 0: not counted in reps.
    var reps: Int
    /// "0:45" or "5 km" for work that is not counted in reps.
    var measure: String
    /// The set can be logged from the card.
    var canLog: Bool
    var setsDone: Int
    var setsPlanned: Int
    /// The phase when the rest is over. The set fields above already name that set.
    var afterRest: String
    /// Seconds since 1970. The clock runs by itself from here.
    var startedAt: Double
    /// Set while the workout is paused: the seconds on the stopped clock.
    var pausedElapsed: Double?
    var restStart: Double?
    var restEnd: Double?
  }

  var sessionId: String
  var workoutName: String
  /// Where a tap on the card goes.
  var url: String
}
// END WorkoutActivityAttributes

/// The app and its widgets talk through this shared store.
enum GlanceStore {
  static let group = "group.com.overload.tracker"
  static let widgetsKey = "glance.widgets"
  static let actionKey = "glance.action."
  /// What the card shows right after "log", made by the app ahead of time.
  static let afterLogKey = "glance.afterLog"
  static let actionNote = Notification.Name("overload.glance.action")
  static let ackNote = Notification.Name("overload.glance.ack")

  static var defaults: UserDefaults? { UserDefaults(suiteName: group) }
}
