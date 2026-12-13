import SwiftUI
import WidgetKit

struct TrainingWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "training", provider: GlanceProvider()) { entry in
      TrainingRoot(entry: entry)
    }
    .configurationDisplayName("Today's workout")
    .description("Your session for today, and the muscles it trains.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    .contentMarginsDisabled()
  }
}

struct TrainingRoot: View {
  @Environment(\.widgetFamily) private var family
  let entry: GlanceEntry

  var body: some View {
    let words = TrainingWords(entry)
    switch family {
    case .systemMedium:
      TrainingMedium(entry: entry, words: words)
        .containerBackground(for: .widget) { Sky(p: entry.palette) }.widgetURL(words.url)
    case .accessoryCircular:
      TrainingCircle(entry: entry).containerBackground(for: .widget) { Color.clear }.widgetURL(words.url)
    case .accessoryRectangular:
      TrainingBar(words: words).containerBackground(for: .widget) { Color.clear }.widgetURL(words.url)
    case .accessoryInline:
      Text(words.inline).widgetURL(words.url)
    default:
      TrainingSmall(entry: entry, words: words)
        .containerBackground(for: .widget) { Sky(p: entry.palette) }.widgetURL(words.url)
    }
  }
}

/// What the training widgets say: a live workout first, then today's session.
struct TrainingWords {
  let live: GlanceData.Live?
  let label: String
  let title: String
  let line: String
  let glow: [Double]
  let button: String?
  let icon: String
  let buttonUrl: URL
  let url: URL

  init(_ entry: GlanceEntry) {
    let none = Array(repeating: 0.0, count: 8)
    if let live = entry.data?.live {
      self.live = live
      label = live.pausedElapsed == nil ? "Training now" : "Paused"
      title = live.name
      line = ""
      glow = entry.session?.glow ?? none
      button = "Back to it"
      icon = "arrow.right"
      url = URL(string: live.url) ?? Links.today
      buttonUrl = url
      return
    }
    live = nil
    url = Links.today
    guard let s = entry.session else {
      label = "Today"; title = "Ready to train?"; line = "Open Overload for today's session"
      glow = none; button = nil; icon = ""; buttonUrl = Links.today
      return
    }
    glow = s.glow
    title = s.title
    line = s.line
    switch s.kind {
    case "complete":
      label = "Done today"; button = nil; icon = "checkmark"; buttonUrl = Links.today
    case "rest":
      label = "Today"; button = nil; icon = ""; buttonUrl = Links.today
    case "new":
      label = "Today"; button = "Build it"; icon = "arrow.right"; buttonUrl = Links.today
    default:
      label = s.lead.isEmpty ? "Today" : "Today · \(s.lead)"
      button = "Start"; icon = "play.fill"; buttonUrl = Links.start
    }
  }

  /// "Day 2" when the session has a day, else the whole label.
  var shortLabel: String {
    if live != nil { return pausedOrNow }
    return label.components(separatedBy: " · ").last ?? label
  }

  private var pausedOrNow: String { live?.pausedElapsed == nil ? "Now" : "Paused" }

  var inline: String {
    if live != nil { return "\(label): \(title)" }
    return label == "Done today" ? "Done: \(title)" : title
  }
}

struct TrainingLabel: View {
  let words: TrainingWords
  let p: Palette
  /// The small tile has room for one part: "Day 2", not "Today · Day 2".
  var short = false

  var body: some View {
    HStack(spacing: 5) {
      if words.label == "Done today" {
        Image(systemName: "checkmark.circle.fill").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.lit)
      }
      if let live = words.live, live.pausedElapsed == nil { Circle().fill(Color(hex: 0x10b981)).frame(width: 7, height: 7) }
      Text(short ? words.shortLabel : words.label).font(.label(13)).foregroundStyle(p.soft).lineLimit(1)
    }
  }
}

struct TrainingName: View {
  let words: TrainingWords
  let p: Palette
  let size: CGFloat

  /// Long names step down a size, so a word never breaks.
  private var fit: CGFloat {
    let longest = words.title.split(separator: " ").map(\.count).max() ?? 0
    if longest > 10 || words.title.count > 16 { return size * 0.74 }
    if longest > 7 || words.title.count > 9 { return size * 0.85 }
    return size
  }

  var body: some View {
    Text(words.title)
      .font(.display(fit)).foregroundStyle(p.text)
      .lineSpacing(-2)
      .lineLimit(2).minimumScaleFactor(0.7)
      .fixedSize(horizontal: false, vertical: true)
  }
}

struct TrainingLine: View {
  let words: TrainingWords
  let p: Palette
  var clock: CGFloat = 22
  var body: some View {
    if let live = words.live {
      Elapsed(startedAt: live.startedAt, pausedElapsed: live.pausedElapsed)
        .font(.display(clock)).monospacedDigit().foregroundStyle(p.text)
    } else if !words.line.isEmpty {
      Text(words.line).font(.label(13)).foregroundStyle(p.soft).lineLimit(2)
    }
  }
}

struct TrainingSmall: View {
  let entry: GlanceEntry
  let words: TrainingWords

  var body: some View {
    let p = entry.palette
    let sky = p.sky[2]
    ZStack(alignment: .topLeading) {
      FigureWindow(p: p, figure: entry.data?.training?.figure ?? "m", glow: words.glow, zoom: 1.32, aim: 0.34)
        .frame(width: 128)
        .frame(maxWidth: .infinity, alignment: .trailing)
        .offset(x: 20)
      // The name stands on the body's lower half: the sky comes back under it.
      LinearGradient(stops: [
        .init(color: sky.opacity(0), location: 0.34), .init(color: sky.opacity(0.86), location: 0.68),
        .init(color: sky, location: 1),
      ], startPoint: .top, endPoint: .bottom)
      VStack(alignment: .leading, spacing: 2) {
        TrainingLabel(words: words, p: p, short: true)
        Spacer(minLength: 0)
        TrainingName(words: words, p: p, size: 27)
        if words.live != nil { TrainingLine(words: words, p: p) }
      }
      .padding(16)
    }
    .accessibilityElement(children: .combine)
  }
}

struct TrainingMedium: View {
  let entry: GlanceEntry
  let words: TrainingWords

  var body: some View {
    let p = entry.palette
    HStack(spacing: 0) {
      // A name on two lines takes the place of the small line under it.
      ViewThatFits(in: .vertical) {
        column(p, line: true)
        column(p, line: false)
      }
      .padding(.leading, 18).padding(.vertical, 16)
      .frame(maxWidth: .infinity, alignment: .leading)
      FigureWindow(p: p, figure: entry.data?.training?.figure ?? "m", glow: words.glow)
        .frame(width: 142)
        .padding(.trailing, 6)
    }
  }

  private func column(_ p: Palette, line: Bool) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      TrainingLabel(words: words, p: p)
      TrainingName(words: words, p: p, size: 28)
      if line { TrainingLine(words: words, p: p, clock: 17) }
      Spacer(minLength: 4)
      TrainingFoot(entry: entry, words: words, p: p)
    }
  }
}

/// The main button, or the week when there is nothing to start.
struct TrainingFoot: View {
  let entry: GlanceEntry
  let words: TrainingWords
  let p: Palette

  var body: some View {
    if let button = words.button {
      Link(destination: words.buttonUrl) { Pill(title: button, icon: words.icon, p: p) }
    } else {
      WeekDots(entry: entry, p: p).frame(maxWidth: 168)
    }
  }
}

// MARK: - Lock Screen

struct TrainingCircle: View {
  let entry: GlanceEntry

  var body: some View {
    let trained = entry.week.filter(\.trained).count
    ZStack {
      AccessoryWidgetBackground()
      VStack(spacing: -1) {
        Image(systemName: "dumbbell.fill").font(.system(size: 15, weight: .semibold)).widgetAccentable()
        Text("\(trained)").font(.system(size: 19, weight: .bold))
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(trained) workouts this week")
  }
}

struct TrainingBar: View {
  let words: TrainingWords

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      HStack(spacing: 4) {
        Image(systemName: words.label == "Done today" ? "checkmark.circle.fill" : "dumbbell.fill").font(.system(size: 11))
        Text(words.label).font(.system(size: 13, weight: .medium))
      }
      .opacity(0.8)
      Text(words.title).font(.system(size: 18, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7).widgetAccentable()
      if let live = words.live {
        Elapsed(startedAt: live.startedAt, pausedElapsed: live.pausedElapsed)
          .font(.system(size: 14, weight: .medium)).monospacedDigit().opacity(0.8)
      } else {
        Text(words.line).font(.system(size: 13, weight: .medium)).opacity(0.8).lineLimit(1).minimumScaleFactor(0.8)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}
