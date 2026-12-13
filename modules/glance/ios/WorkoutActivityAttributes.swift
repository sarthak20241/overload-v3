import ActivityKit
import Foundation

// A copy of the struct in targets/widget/_shared/WorkoutActivity.swift, which
// says what each field means. A pod cannot read the widget's files, and
// ActivityKit pairs the two by name. Change both: lib/glanceAttributes.test.ts
// fails when they differ.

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
