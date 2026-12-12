import Foundation
import WidgetKit

// What the app last wrote for the widgets (lib/widgetData.ts builds it).

struct GlanceData: Codable {
  var theme: String?
  var fuel: Fuel?
  var training: Training?
  var live: Live?
  /// What a signed-in person can log from the widget. nil: the button opens the app.
  var quick: Quick?
  var note: Note?

  struct Quick: Codable {
    /// The plan and the app have the mic, and the meal camera.
    var mic: Bool
    var camera: Bool
    /// Usual foods: day, then meal ("breakfast", "lunch", "dinner", "snack").
    var foods: [String: [String: [Food]]]
  }

  struct Food: Codable {
    var key: String
    var name: String
    var kcal: Double
    var protein: Double
    var carb: Double
    var fat: Double
    /// The whole food for the app; the widget only carries it.
    var line: String

    var json: String { (try? JSONEncoder().encode(self)).flatMap { String(data: $0, encoding: .utf8) } ?? "" }
  }

  /// A short message after a tap. It leaves at `until`.
  struct Note: Codable {
    /// "added", "ask", "failed"
    var kind: String
    var text: String
    var sub: String
    var undo: String?
    var until: Double
  }

  struct Macros: Codable {
    var kcal: Double
    var protein: Double
    var carb: Double
    var fat: Double
    static let zero = Macros(kcal: 0, protein: 0, carb: 0, fat: 0)
  }

  struct Fuel: Codable {
    /// The local day the numbers belong to, yyyy-mm-dd.
    var day: String
    var eaten: Macros
    /// The goal of each day, today and the days after it (fuel days differ).
    var goals: [String: Macros]
  }

  struct Session: Codable {
    var day: String
    /// "planned", "rest", "complete", "new"
    var kind: String
    var title: String
    /// "Day 2", or empty.
    var lead: String
    /// "6 exercises · 18 sets", or what comes next.
    var line: String
    /// How strong each area is lit, in HOLOGRAM_AREAS order.
    var glow: [Double]
  }

  struct Training: Codable {
    var sessions: [Session]
    /// Local days with a finished workout.
    var trained: [String]
    /// "m" or "f"
    var figure: String
  }

  struct Live: Codable {
    var name: String
    var startedAt: Double
    var pausedElapsed: Double?
    var url: String
  }

  static func load() -> GlanceData? {
    guard let raw = GlanceStore.defaults?.string(forKey: GlanceStore.widgetsKey)?.data(using: .utf8) else { return nil }
    return try? JSONDecoder().decode(GlanceData.self, from: raw)
  }
}

enum Day {
  static func iso(_ date: Date) -> String {
    let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /// The hours when the meal changes, the same as mealForNow in lib/widgetData.ts.
  static let mealHours = [4, 11, 16, 22]

  static func meal(_ date: Date) -> String {
    switch Calendar.current.component(.hour, from: date) {
    case 4..<11: return "breakfast"
    case 11..<16: return "lunch"
    case 16..<22: return "dinner"
    default: return "snack"
    }
  }

  static func next(after date: Date) -> Date {
    let cal = Calendar.current
    return cal.date(byAdding: .day, value: 1, to: cal.startOfDay(for: date)) ?? date.addingTimeInterval(86_400)
  }
}

/// One moment on the widget: the saved data, read for that day.
struct GlanceEntry: TimelineEntry {
  let date: Date
  let data: GlanceData?
  /// "listening" or "thinking" while the widget's mic works.
  var voice: String?
  /// The widget's mic can start without the app (iOS 18, and the person allowed it).
  var micReady = false

  var note: GlanceData.Note? {
    guard voice == nil, let note = data?.note, note.until > date.timeIntervalSince1970 else { return nil }
    return note
  }

  /// The usual foods for this meal and this day, the best first.
  var foods: [GlanceData.Food] {
    guard let days = data?.quick?.foods, let day = days.keys.sorted().last(where: { $0 <= today }) else { return [] }
    return days[day]?[Day.meal(date)] ?? []
  }

  var palette: Palette { .named(data?.theme) }
  var today: String { Day.iso(date) }

  /// Today's food. A new day starts at zero with that day's goal.
  var fuel: (eaten: GlanceData.Macros, goal: GlanceData.Macros)? {
    guard let fuel = data?.fuel else { return nil }
    let last = fuel.goals.keys.sorted().last(where: { $0 <= today }).flatMap { fuel.goals[$0] }
    guard let goal = fuel.goals[today] ?? last, goal.kcal > 0 else { return nil }
    return (fuel.day == today ? fuel.eaten : .zero, goal)
  }

  /// Today's session: the newest one saved for today or before. A finished
  /// session from an earlier day says nothing about today.
  var session: GlanceData.Session? {
    let saved = data?.training?.sessions.sorted { $0.day < $1.day }.last { $0.day <= today }
    guard let saved else { return nil }
    if saved.day == today || saved.kind == "planned" || saved.kind == "new" { return saved }
    return nil
  }

  /// This week, first day to last: trained or not, and which one is today.
  var week: [(letter: String, trained: Bool, isToday: Bool, isAhead: Bool)] {
    let cal = Calendar.current
    guard let start = cal.dateInterval(of: .weekOfYear, for: date)?.start else { return [] }
    let trained = Set(data?.training?.trained ?? [])
    return (0..<7).compactMap { i in
      guard let d = cal.date(byAdding: .day, value: i, to: start) else { return nil }
      let iso = Day.iso(d)
      let letter = cal.veryShortStandaloneWeekdaySymbols[cal.component(.weekday, from: d) - 1]
      return (letter, trained.contains(iso), iso == today, iso > today)
    }
  }
}

struct GlanceProvider: TimelineProvider {
  func placeholder(in context: Context) -> GlanceEntry { GlanceEntry(date: .now, data: .sample) }

  func getSnapshot(in context: Context, completion: @escaping (GlanceEntry) -> Void) {
    let data = GlanceData.load()
    // The widget gallery shows a full example, not an empty first run.
    completion(GlanceEntry(date: .now, data: context.isPreview && data?.training == nil ? .sample : data))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<GlanceEntry>) -> Void) {
    let data = GlanceData.load()
    let now = Date.now
    // The app reloads the widgets on every change. By themselves they change with
    // a new day (food goes back to zero, the next session comes up), with the meal
    // of the hour (other usual foods), and when a message has been up long enough.
    let tomorrow = Day.next(after: now)
    var dates = [now, tomorrow, Day.next(after: tomorrow)]
    for day in [Calendar.current.startOfDay(for: now), tomorrow] {
      dates += Day.mealHours.compactMap { Calendar.current.date(bySettingHour: $0, minute: 0, second: 0, of: day) }
    }
    let voice = GlanceStore.voicePhase
    var voiceEnds = now
    if voice != nil { voiceEnds = now.addingTimeInterval(65); dates.append(voiceEnds) }
    if let until = data?.note?.until { dates.append(Date(timeIntervalSince1970: until)) }
    let micReady = GlanceStore.defaults?.bool(forKey: GlanceStore.micKey) ?? false
    let entries = dates.filter { $0 >= now }.sorted().map {
      GlanceEntry(date: $0, data: data, voice: $0 < voiceEnds || $0 == now ? voice : nil, micReady: micReady)
    }
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}

extension GlanceData {
  static var sample: GlanceData {
    let today = Date.now
    let iso = Day.iso(today)
    let back = { (n: Int) in Day.iso(Calendar.current.date(byAdding: .day, value: -n, to: today) ?? today) }
    return GlanceData(
      theme: "dark",
      fuel: Fuel(
        day: iso,
        eaten: Macros(kcal: 1160, protein: 92, carb: 118, fat: 36),
        goals: [iso: Macros(kcal: 2400, protein: 160, carb: 260, fat: 70)]
      ),
      training: Training(
        sessions: [Session(
          day: iso, kind: "planned", title: "Push", lead: "Day 1", line: "6 exercises · 18 sets",
          glow: [1, 0, 0.8, 0.7, 0, 0, 0, 0]
        )],
        trained: [back(1), back(3)],
        figure: "m"
      ),
      live: nil,
      quick: Quick(mic: true, camera: true, foods: [iso: Dictionary(uniqueKeysWithValues: ["breakfast", "lunch", "dinner", "snack"].map { meal in
        (meal, [("Oats", 320.0), ("Banana", 105.0)].map { Food(key: $0.0, name: $0.0, kcal: $0.1, protein: 0, carb: 0, fat: 0, line: "") })
      })]),
      note: nil
    )
  }
}
