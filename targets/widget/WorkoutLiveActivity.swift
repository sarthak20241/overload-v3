import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/// The running workout on the Lock Screen and in the Dynamic Island: see the
/// set, log it, rest, go on. The phone stays locked.
struct WorkoutLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: WorkoutActivityAttributes.self) { context in
      let card = LiveCard(context.state, session: context.attributes.sessionId, stale: context.isStale)
      LockScreenCard(card: card)
        .activityBackgroundTint(card.p.sky[1])
        .activitySystemActionForegroundColor(card.p.text)
        .widgetURL(URL(string: context.attributes.url))
    } dynamicIsland: { context in
      let card = LiveCard(context.state, session: context.attributes.sessionId, stale: context.isStale, island: true)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading, priority: 1) {
          // Beside the camera there is room for a few letters only: the name goes below.
          Group {
            if let rest = card.rest {
              RestClock(rest: rest, size: 24, color: card.p.lit)
            } else {
              Text(card.phase == "next" ? "Up next" : CardWords.under(card))
                .font(.label(15)).foregroundStyle(card.p.soft).lineLimit(1).minimumScaleFactor(0.8)
            }
          }
          .padding(.leading, 6).padding(.top, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          Group {
            if card.isRest { MoreRest(card: card) } else { CardClock(card: card, size: 15) }
          }
          .padding(.trailing, 6).padding(.top, 4)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 10) {
            IslandName(card: card)
            CardControls(card: card, height: 46)
          }
          .padding(.horizontal, 6).padding(.top, 4).padding(.bottom, 4)
        }
      } compactLeading: {
        CardRing(card: card, line: 3.5).frame(width: 22, height: 22).padding(.leading, 2)
      } compactTrailing: {
        IslandTrailing(card: card)
      } minimal: {
        CardRing(card: card, line: 3.5).frame(width: 22, height: 22)
      }
      .widgetURL(URL(string: context.attributes.url))
      .keylineTint(card.p.lit)
    }
  }
}

/// The card's state, read for this moment.
struct LiveCard {
  let state: WorkoutActivityAttributes.ContentState
  let session: String
  let p: Palette
  let phase: String

  init(_ state: WorkoutActivityAttributes.ContentState, session: String, stale: Bool, island: Bool = false) {
    self.state = state
    self.session = session
    // The island is always black, so a light theme takes the dark colours there.
    p = .named(island && state.theme == "light" ? "dark" : state.theme)
    // iOS marks the card old when the rest is over: the next set is due. For a rest
    // under two minutes it does so up to two minutes after the last change.
    let over = stale || (state.restEnd ?? 0) <= Date().timeIntervalSince1970
    phase = state.phase == "rest" && over ? state.afterRest : state.phase
  }

  var isRest: Bool { phase == "rest" }
  /// What the buttons do. A rest shows the next set's own buttons the whole time: iOS can
  /// redraw the card a minute late, and then nothing the person needs waits for 0:00.
  var step: String { isRest ? state.afterRest : phase }
  var part: Double { state.setsPlanned > 0 ? Double(state.setsDone) / Double(state.setsPlanned) : 0 }
  var rest: ClosedRange<Date>? {
    guard isRest, let a = state.restStart, let b = state.restEnd, b > a else { return nil }
    return Date(timeIntervalSince1970: a)...Date(timeIntervalSince1970: b)
  }

  /// "80 kg × 8"
  var load: String {
    if state.reps > 0 { return state.weight.isEmpty ? "\(state.reps) reps" : "\(state.weight) × \(state.reps)" }
    return [state.weight, state.measure].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  /// "80×8", for the small island.
  var shortLoad: String {
    if state.reps > 0 {
      let number = state.weight.replacingOccurrences(of: " kg", with: "").replacingOccurrences(of: " lbs", with: "")
      return number.isEmpty ? "×\(state.reps)" : "\(number)×\(state.reps)"
    }
    return state.measure.isEmpty ? state.weight : state.measure
  }
}

// MARK: - Parts

struct CardClock: View {
  @Environment(\.isLuminanceReduced) private var dim
  let card: LiveCard
  var size: CGFloat = 15

  var body: some View {
    HStack(spacing: 4) {
      if card.phase == "paused" { Image(systemName: "pause.fill").font(.system(size: size - 5)) }
      if card.state.pausedElapsed != nil {
        Elapsed(startedAt: card.state.startedAt, pausedElapsed: card.state.pausedElapsed).monospacedDigit()
      } else {
        // A running clock takes all the width it gets, so it gets a fixed one.
        Elapsed(startedAt: card.state.startedAt, pausedElapsed: nil)
          .monospacedDigit()
          .multilineTextAlignment(.trailing)
          .frame(maxWidth: 66, alignment: .trailing)
          .opacity(dim ? 0 : 1) // "2:--" on a dim screen
      }
    }
    .font(.system(size: size, weight: .semibold))
    .foregroundStyle(card.p.soft)
    .lineLimit(1)
  }
}

/// Counts down by itself and stays on 0:00. It does not count up after that: "0:35" over
/// the rest reads the same as 35 seconds left. On a dim (always-on) screen iOS writes a
/// running clock as "1:--", so there it says when the rest ends.
struct RestClock: View {
  @Environment(\.isLuminanceReduced) private var dim
  let rest: ClosedRange<Date>
  let size: CGFloat
  let color: Color

  var body: some View {
    if dim {
      Text("until \(rest.upperBound, style: .time)")
        .font(.display(size * 0.7)).foregroundStyle(color)
        .lineLimit(1).minimumScaleFactor(0.7)
    } else {
      Text(timerInterval: rest, countsDown: true)
        .font(.display(size)).monospacedDigit().foregroundStyle(color)
        .lineLimit(1).multilineTextAlignment(.leading)
        .frame(width: size * 3, alignment: .leading)
        .accessibilityLabel("Rest clock")
    }
  }
}

struct MoreRest: View {
  let card: LiveCard

  var body: some View {
    Button(intent: MoreRestIntent(sessionId: card.session, add: 15)) {
      Text("+15 s").font(.system(size: 14, weight: .semibold)).foregroundStyle(card.p.text)
        .padding(.horizontal, 13).frame(height: 30)
        .background(Capsule().fill(card.p.track))
    }
    .buttonStyle(.plain).accessibilityLabel("15 more seconds of rest")
  }
}

/// The set ring. While resting it empties with the clock.
struct CardRing: View {
  let card: LiveCard
  let line: CGFloat

  var body: some View {
    if let rest = card.rest {
      ProgressView(timerInterval: rest, countsDown: true) { EmptyView() } currentValueLabel: { EmptyView() }
        .progressViewStyle(.circular)
        .tint(card.p.lit)
    } else {
      Ring(part: max(card.part, 0.02), color: card.p.accent, track: .white.opacity(0.22), line: line) {
        Image(systemName: icon).font(.system(size: 8, weight: .black)).foregroundStyle(card.p.accent)
      }
    }
  }

  private var icon: String {
    switch card.phase {
    case "paused": return "pause.fill"
    case "done": return "checkmark"
    case "next": return "arrow.right"
    default: return "dumbbell.fill"
    }
  }
}

struct IslandTrailing: View {
  @Environment(\.isLuminanceReduced) private var dim
  let card: LiveCard

  var body: some View {
    Group {
      if let rest = card.rest {
        Text(timerInterval: rest, countsDown: true)
          .monospacedDigit()
          .multilineTextAlignment(.trailing)
          .frame(width: 42, alignment: .trailing)
          .opacity(dim ? 0 : 1) // "1:--" on a dim screen: the ring stays
          .foregroundStyle(card.p.lit)
      } else {
        switch card.phase {
        case "paused": Text("Paused").foregroundStyle(card.p.soft)
        case "done": Text("Done").foregroundStyle(card.p.text)
        case "next": Text("Next").foregroundStyle(card.p.text)
        default: Text(card.shortLoad).foregroundStyle(card.p.text).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: 62)
        }
      }
    }
    .font(.system(size: 15, weight: .semibold))
    .padding(.trailing, 2)
  }
}

struct IslandName: View {
  let card: LiveCard

  var body: some View {
    if card.isRest {
      Text(CardWords.then(card))
        .font(.label(15)).foregroundStyle(card.p.text).lineLimit(1).minimumScaleFactor(0.8)
    } else {
      Text(card.state.exercise)
        .font(.display(21)).foregroundStyle(card.p.text).lineLimit(1).minimumScaleFactor(0.75)
    }
  }
}

enum CardWords {
  /// Under the rest clock: what comes after it.
  static func then(_ card: LiveCard) -> String {
    switch card.state.afterRest {
    case "done": return card.state.exercise
    case "next": return "Then \(card.state.exercise)"
    default: return "Then \(card.state.exercise) · \(card.state.setLabel)"
    }
  }

  static func under(_ card: LiveCard) -> String {
    switch card.phase {
    case "done": return "Every set is logged"
    case "paused": return "Paused"
    default: return card.state.setLabel
    }
  }
}

/// One dash for each planned set; the logged ones are bright.
struct SetDashes: View {
  let card: LiveCard

  var body: some View {
    if card.state.setsPlanned > 0, card.state.setsPlanned <= 10 {
      HStack(spacing: 4) {
        ForEach(0..<card.state.setsPlanned, id: \.self) { i in
          Capsule()
            .fill(i < card.state.setsDone ? card.p.lit : (i == card.state.setsDone ? card.p.text.opacity(0.55) : card.p.track))
            .frame(width: 16, height: 4)
        }
      }
      .accessibilityHidden(true)
    }
  }
}

struct RoundButton<I: AppIntent>: View {
  let intent: I
  let icon: String
  let label: String
  let card: LiveCard
  var size: CGFloat = 40

  var body: some View {
    Button(intent: intent) {
      Image(systemName: icon)
        .font(.system(size: size * 0.36, weight: .bold))
        .foregroundStyle(card.p.text)
        .frame(width: size, height: size)
        .background(Circle().fill(card.p.track))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}

/// The row of buttons for this moment. One accent button, always on the right.
struct CardControls: View {
  let card: LiveCard
  var height: CGFloat = 50

  var body: some View {
    let s = card.state
    let p = card.p
    switch card.step {
    case "lift" where s.canLog:
      HStack(spacing: 0) {
        if !s.weight.isEmpty {
          Text(s.weight).font(.display(height * 0.56)).foregroundStyle(p.text).lineLimit(1).minimumScaleFactor(0.6)
          Spacer(minLength: 8)
        }
        HStack(spacing: 4) {
          RoundButton(intent: AdjustRepsIntent(sessionId: card.session, setKey: s.setKey, by: -1), icon: "minus", label: "One rep less", card: card, size: height - 12)
          VStack(spacing: -2) {
            Text("\(s.reps)").font(.display(height * 0.56)).foregroundStyle(p.text).contentTransition(.numericText(value: Double(s.reps)))
            Text("reps").font(.label(11)).foregroundStyle(p.soft)
          }
          .frame(width: 46)
          RoundButton(intent: AdjustRepsIntent(sessionId: card.session, setKey: s.setKey, by: 1), icon: "plus", label: "One rep more", card: card, size: height - 12)
        }
        Spacer(minLength: 10)
        Button(intent: LogSetIntent(sessionId: card.session, setKey: s.setKey)) {
          Image(systemName: "checkmark").font(.system(size: 20, weight: .heavy)).foregroundStyle(p.onAccent)
            .frame(width: s.weight.isEmpty ? 110 : 72, height: height)
            .background(Capsule().fill(p.accent))
        }
        .buttonStyle(.plain).accessibilityLabel("Log this set")
      }
    case "next":
      HStack(spacing: 12) {
        Text(card.load.isEmpty ? s.setLabel : card.load)
          .font(.display(height * 0.5)).foregroundStyle(p.text).lineLimit(1).minimumScaleFactor(0.6)
        Spacer(minLength: 8)
        Button(intent: NextExerciseIntent(sessionId: card.session, setKey: s.setKey)) {
          HStack(spacing: 7) {
            Text("Start").font(.system(size: 16, weight: .bold))
            Image(systemName: "arrow.right").font(.system(size: 14, weight: .heavy))
          }
          .foregroundStyle(p.onAccent).padding(.horizontal, 20).frame(height: height)
          .background(Capsule().fill(p.accent))
        }
        .buttonStyle(.plain).accessibilityLabel("Start \(s.exercise)")
      }
    default:
      // Paused, all done, or a set the card cannot log (time, distance): the tap opens the workout.
      HStack(spacing: 12) {
        Text(card.step == "done" ? "Nice work" : card.load)
          .font(.display(height * 0.5)).foregroundStyle(p.text).lineLimit(1).minimumScaleFactor(0.6)
        Spacer(minLength: 8)
        HStack(spacing: 7) {
          Text(card.step == "done" ? "Finish" : card.step == "paused" ? "Go on" : "Open").font(.system(size: 16, weight: .bold))
          Image(systemName: "arrow.right").font(.system(size: 14, weight: .heavy))
        }
        .foregroundStyle(p.onAccent).padding(.horizontal, 20).frame(height: height)
        .background(Capsule().fill(p.accent))
      }
    }
  }
}

// MARK: - Lock Screen

struct LockScreenCard: View {
  let card: LiveCard

  var body: some View {
    let p = card.p
    VStack(alignment: .leading, spacing: 0) {
      if let rest = card.rest {
        HStack(spacing: 10) {
          Text("Rest").font(.display(21)).foregroundStyle(p.soft)
          RestClock(rest: rest, size: 30, color: p.text)
          Spacer(minLength: 0)
          MoreRest(card: card)
        }
        .frame(height: 32)
      } else {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
          Text(card.state.exercise)
            .font(.display(21)).foregroundStyle(p.text).lineLimit(1).minimumScaleFactor(0.75)
          Spacer(minLength: 0)
          CardClock(card: card)
        }
      }
      HStack(spacing: 10) {
        Text(card.isRest ? CardWords.then(card) : CardWords.under(card))
          .font(.label(14)).foregroundStyle(p.soft).lineLimit(1)
        Spacer(minLength: 0)
        if !card.isRest { SetDashes(card: card) }
      }
      .padding(.top, 3)
      Spacer(minLength: 8)
      CardControls(card: card)
      if let rest = card.rest {
        ProgressView(timerInterval: rest, countsDown: true) { EmptyView() } currentValueLabel: { EmptyView() }
          .progressViewStyle(.linear).tint(p.lit)
          .padding(.top, 10)
      }
    }
    .padding(.horizontal, 20)
    .padding(.top, 17)
    .padding(.bottom, card.isRest ? 14 : 18)
    .frame(height: 156)
    .background(LinearGradient(colors: [p.sky[0], p.sky[1]], startPoint: .top, endPoint: .bottom))
  }
}
