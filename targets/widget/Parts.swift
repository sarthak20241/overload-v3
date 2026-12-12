import SwiftUI
import WidgetKit

// MARK: - The body

/// The hologram body of the app's dashboard, with the trained areas lit.
/// The pictures come from scripts/body-hologram/render-widget.sh.
struct Figure: View {
  let p: Palette
  /// "m" or "f"
  let figure: String
  let glow: [Double]

  static let areas = ["chest", "back", "shoulders", "arms", "core", "glutes", "legs", "calves"]
  /// Width to height of a picture.
  static let shape: CGFloat = 850.0 / 1100.0

  private func strength(_ names: [String]) -> Double {
    zip(Self.areas, glow).reduce(0) { $0 + (names.contains($1.0) ? $1.1 : 0) }
  }

  /// The side that shows more of today's work.
  var side: String {
    strength(["back", "glutes", "calves"]) > strength(["chest", "core", "shoulders"]) + 0.4 * strength(["legs"]) ? "back" : "front"
  }

  /// Where the middle of today's work is, from the head (0) to the feet (1).
  var focus: CGFloat {
    let heights: [CGFloat] = [0.29, 0.34, 0.25, 0.38, 0.42, 0.50, 0.66, 0.80]
    let total = glow.reduce(0, +)
    guard total > 0 else { return 0.36 }
    return zip(heights, glow).reduce(0) { $0 + $1.0 * CGFloat($1.1) } / CGFloat(total)
  }

  var body: some View {
    let name = "body-\(figure == "f" ? "f" : "m")-\(side)"
    ZStack {
      Image(name).resizable().foregroundStyle(p.body)
      ForEach(Array(zip(Self.areas, glow)), id: \.0) { area, on in
        if on > 0, UIImage(named: "\(name)-\(area)") != nil {
          Image("\(name)-\(area)").resizable().foregroundStyle(p.lit).opacity(0.35 + 0.65 * on)
            .widgetAccentable()
        }
      }
    }
    .aspectRatio(Self.shape, contentMode: .fit)
  }
}

/// The body, zoomed on today's muscles and soft at its edges, so it stands in
/// the sky and not in a box.
struct FigureWindow: View {
  let p: Palette
  let figure: String
  let glow: [Double]
  /// Body height against the window's height.
  var zoom: CGFloat = 1.5
  /// Where today's muscles should sit: 0 is the top of the window, 1 its foot.
  var aim: CGFloat = 0.5

  var body: some View {
    GeometryReader { box in
      let figureView = Figure(p: p, figure: figure, glow: glow)
      let height = box.size.height * zoom
      // Never show above the head or under the feet.
      let wanted = box.size.height * aim - height * figureView.focus
      let top = min(0, max(box.size.height - height, wanted))
      // The head is in the window, or the body must fade in softly from above.
      let fadeIn: CGFloat = top < -height * 0.04 ? 0.26 : 0.02
      figureView
        .frame(width: height * Figure.shape, height: height)
        .position(x: box.size.width / 2, y: top + height / 2)
        .mask(
          LinearGradient(stops: [
            .init(color: .clear, location: 0), .init(color: .black, location: fadeIn),
            .init(color: .black, location: 0.72), .init(color: .clear, location: 1),
          ], startPoint: .top, endPoint: .bottom)
          .frame(width: box.size.width + 80, height: box.size.height)
        )
    }
    .accessibilityHidden(true)
  }
}

// MARK: - Numbers

struct Ring<Middle: View>: View {
  let part: Double
  let color: Color
  let track: Color
  var line: CGFloat = 7
  @ViewBuilder var middle: Middle

  var body: some View {
    ZStack {
      Circle().stroke(track, lineWidth: line)
      Circle()
        .trim(from: 0, to: min(1, max(0.004, part)))
        .stroke(color, style: StrokeStyle(lineWidth: line, lineCap: .round))
        .rotationEffect(.degrees(-90))
        .opacity(part > 0 ? 1 : 0)
        .widgetAccentable()
      middle
    }
    .padding(line / 2)
  }
}

struct Bar: View {
  let part: Double
  let color: Color
  let track: Color
  var height: CGFloat = 5

  var body: some View {
    GeometryReader { box in
      ZStack(alignment: .leading) {
        Capsule().fill(track)
        if part > 0 {
          Capsule().fill(color).frame(width: max(height, box.size.width * min(1, part))).widgetAccentable()
        }
      }
    }
    .frame(height: height)
  }
}

struct MacroColumn: View {
  let name: String
  let eaten: Double
  let goal: Double
  let color: Color
  let p: Palette

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(name).font(.label(12)).foregroundStyle(p.soft)
      HStack(alignment: .firstTextBaseline, spacing: 1) {
        Text(Fmt.whole(eaten)).font(.display(17)).foregroundStyle(p.text)
        Text("g").font(.label(11)).foregroundStyle(p.soft)
      }
      Bar(part: goal > 0 ? eaten / goal : 0, color: color, track: p.track)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(name), \(Fmt.whole(eaten)) of \(Fmt.whole(goal)) grams")
  }
}

enum Fmt {
  private static let number: NumberFormatter = {
    let f = NumberFormatter()
    f.numberStyle = .decimal
    f.maximumFractionDigits = 0
    return f
  }()

  static func whole(_ v: Double) -> String { number.string(from: NSNumber(value: v.rounded())) ?? "0" }

  /// 1:02:09 or 12:09
  static func clock(_ seconds: Double) -> String {
    let s = max(0, Int(seconds))
    return s >= 3600
      ? String(format: "%d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
      : String(format: "%d:%02d", s / 60, s % 60)
  }
}

// MARK: - Buttons

/// The one main button of a widget.
struct Pill: View {
  let title: String
  var icon: String?
  let p: Palette
  var wide = false

  var body: some View {
    HStack(spacing: 7) {
      if let icon { Image(systemName: icon).font(.system(size: 13, weight: .bold)) }
      Text(title).font(.system(size: 15, weight: .semibold)).lineLimit(1)
    }
    .foregroundStyle(p.onAccent)
    .padding(.horizontal, 18)
    .frame(maxWidth: wide ? .infinity : nil)
    .frame(height: 38)
    .background(Capsule().fill(p.accent).widgetAccentable())
  }
}

/// The food box, as a quiet field with the accent on its button.
struct FoodField: View {
  let p: Palette

  var body: some View {
    HStack(spacing: 0) {
      Text("What did you eat?").font(.label(15)).foregroundStyle(p.soft).lineLimit(1)
      Spacer(minLength: 8)
      Image(systemName: "plus")
        .font(.system(size: 15, weight: .bold))
        .foregroundStyle(p.onAccent)
        .frame(width: 32, height: 32)
        .background(Circle().fill(p.accent).widgetAccentable())
    }
    .padding(.leading, 16)
    .padding(.trailing, 4)
    .frame(height: 40)
    .background(Capsule().fill(p.track))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Log food")
  }
}

struct WeekDots: View {
  let entry: GlanceEntry
  let p: Palette

  var body: some View {
    HStack(spacing: 0) {
      ForEach(Array(entry.week.enumerated()), id: \.offset) { i, day in
        VStack(spacing: 7) {
          Text(day.letter)
            .font(.system(size: 11, weight: day.isToday ? .bold : .medium))
            .foregroundStyle(day.isToday ? p.text : p.soft)
          ZStack {
            if day.trained {
              Circle().fill(p.lit).widgetAccentable()
            } else if day.isToday {
              Circle().strokeBorder(p.text.opacity(0.7), lineWidth: 1.5)
            } else {
              Circle().fill(p.track)
            }
          }
          .frame(width: 9, height: 9)
        }
        if i < 6 { Spacer(minLength: 0) }
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(entry.week.filter(\.trained).count) workouts this week")
  }
}

/// A clock that runs by itself, or stands still while the workout is paused.
struct Elapsed: View {
  let startedAt: Double
  let pausedElapsed: Double?

  var body: some View {
    if let pausedElapsed {
      Text(Fmt.clock(pausedElapsed))
    } else {
      let start = Date(timeIntervalSince1970: startedAt)
      Text(timerInterval: start...start.addingTimeInterval(12 * 3600), countsDown: false)
    }
  }
}

enum Links {
  static let food = URL(string: "overload:///nutrition?focus=ai")!
  static let fuel = URL(string: "overload:///nutrition")!
  static let today = URL(string: "overload:///(app)?today=open")!
  static let start = URL(string: "overload:///(app)?today=start")!
}
