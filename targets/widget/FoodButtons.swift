import AppIntents
import SwiftUI
import WidgetKit

// Logging food from a widget: say it, take a picture, or tap a usual food.

private let stopRed = Color(hex: 0xff5a52)

/// The round mic. It starts and stops right here; where it cannot (before iOS 18,
/// or the mic is not allowed yet) it opens the app with the mic on.
struct MicCircle: View {
  let entry: GlanceEntry
  var size: CGFloat = 44

  var body: some View {
    if #available(iOS 18.0, *), entry.micReady {
      Button(intent: TalkFoodIntent()) { face }
        .buttonStyle(.plain)
        .accessibilityLabel(entry.voice == "listening" ? "Stop" : entry.voice == "thinking" ? "One moment" : "Say what you ate")
    } else {
      Link(destination: Links.mic) { face }.accessibilityLabel("Say what you ate")
    }
  }

  private var face: some View { MicFace(entry: entry, size: size) }
}

struct MicFace: View {
  let entry: GlanceEntry
  var size: CGFloat = 44

  var body: some View {
    let p = entry.palette
    ZStack {
      switch entry.voice {
      case "listening":
        Circle().fill(stopRed.opacity(0.22))
        Circle().strokeBorder(stopRed, lineWidth: 2)
        RoundedRectangle(cornerRadius: 3.5, style: .continuous).fill(stopRed).frame(width: size * 0.32, height: size * 0.32)
      case "thinking":
        Circle().fill(p.track)
        Image(systemName: "ellipsis").font(.system(size: size * 0.4, weight: .bold)).foregroundStyle(p.text)
      default:
        Circle().fill(p.accent).widgetAccentable()
        Image(systemName: "mic.fill").font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(p.onAccent)
      }
    }
    .frame(width: size, height: size)
  }
}

/// The row at the foot of a food widget.
struct FoodRow: View {
  let entry: GlanceEntry
  var height: CGFloat = 44

  var body: some View {
    let p = entry.palette
    let quick = entry.data?.quick
    let foods = Array(entry.foods.prefix(2))
    HStack(spacing: 8) {
      if let quick, quick.mic || quick.camera || !foods.isEmpty {
        if quick.mic {
          if foods.isEmpty { wideMic(p) } else { MicCircle(entry: entry, size: height) }
        }
        if quick.camera {
          Link(destination: Links.camera) {
            Image(systemName: "camera.fill").font(.system(size: height * 0.37, weight: .semibold)).foregroundStyle(p.text)
              .frame(width: height, height: height)
              .background(Circle().fill(p.track))
          }
          .accessibilityLabel("Take a picture of your meal")
        }
        if foods.isEmpty, !quick.mic {
          logFood(p)
        }
        ForEach(foods, id: \.key) { FoodChip(food: $0, p: p, height: height) }
      } else {
        logFood(p)
      }
    }
  }

  private func logFood(_ p: Palette) -> some View {
    Link(destination: Links.food) { Pill(title: "Log food", icon: "plus", p: p, wide: true) }
  }

  @ViewBuilder private func wideMic(_ p: Palette) -> some View {
    if #available(iOS 18.0, *), entry.micReady {
      Button(intent: TalkFoodIntent()) { wideFace(p) }.buttonStyle(.plain)
    } else {
      Link(destination: Links.mic) { wideFace(p) }
    }
  }

  /// With no usual foods yet, the mic takes the row and says what it does.
  private func wideFace(_ p: Palette) -> some View {
    let on = entry.voice == "listening"
    let busy = entry.voice == "thinking"
    return HStack(spacing: 8) {
      Image(systemName: on ? "stop.fill" : busy ? "ellipsis" : "mic.fill").font(.system(size: 16, weight: .semibold))
      Text(on ? "Stop" : busy ? "One moment" : "Say what you ate").font(.system(size: 15, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
    }
    .foregroundStyle(on ? .white : busy ? p.text : p.onAccent)
    .frame(maxWidth: .infinity).frame(height: height)
    .background(Capsule().fill(on ? stopRed : busy ? p.track : p.accent))
  }
}

/// One usual food. A tap logs it: the widget's number changes, the app stays closed.
struct FoodChip: View {
  let food: GlanceData.Food
  let p: Palette
  let height: CGFloat

  var body: some View {
    Button(intent: LogFoodIntent(food: food.json)) {
      HStack(spacing: 4) {
        // A short name has room for its calories. A long one takes both lines.
        ViewThatFits(in: .horizontal) {
          VStack(alignment: .leading, spacing: 0) {
            Text(food.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(p.text).lineLimit(1).fixedSize()
            Text("\(Fmt.whole(food.kcal)) kcal").font(.label(11)).foregroundStyle(p.soft).lineLimit(1).fixedSize()
          }
          Text(food.name).font(.system(size: 12, weight: .semibold)).foregroundStyle(p.text)
            .lineLimit(2).minimumScaleFactor(0.85).multilineTextAlignment(.leading)
        }
        Spacer(minLength: 0)
        Image(systemName: "plus").font(.system(size: 11, weight: .bold)).foregroundStyle(p.soft)
      }
      .padding(.leading, 13).padding(.trailing, 11)
      .frame(maxWidth: .infinity).frame(height: height)
      .background(Capsule().fill(p.track))
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Log \(food.name), \(Fmt.whole(food.kcal)) calories")
  }
}

/// What the last tap did, or what the mic does now.
struct FoodSays {
  let text: String
  let sub: String
  let undo: String?
  let url: URL?

  init?(_ entry: GlanceEntry) {
    switch entry.voice {
    case "listening": text = "Listening"; sub = "Say what you ate"; undo = nil; url = nil
    case "thinking": text = "One moment"; sub = "Writing it down"; undo = nil; url = nil
    default:
      guard let note = entry.note else { return nil }
      text = note.text
      sub = note.sub
      undo = note.undo
      url = note.kind == "ask" ? Links.said : note.kind == "failed" ? (entry.micReady ? Links.food : Links.mic) : nil
    }
  }
}

struct FoodMessage: View {
  let says: FoodSays
  let p: Palette
  var small = false

  var body: some View {
    HStack(spacing: 10) {
      if let url = says.url { Link(destination: url) { words } } else { words }
      if let undo = says.undo {
        Button(intent: UndoFoodIntent(undo: undo)) {
          Image(systemName: "arrow.uturn.backward").font(.system(size: 14, weight: .bold)).foregroundStyle(p.text)
            .frame(width: 36, height: 36)
            .background(Circle().fill(p.track))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Take it off again")
      }
    }
  }

  private var words: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(says.text).font(.system(size: small ? 16 : 15, weight: .semibold)).foregroundStyle(p.text)
        .lineLimit(2).minimumScaleFactor(0.85)
      Text(says.sub).font(.label(13)).foregroundStyle(p.soft).lineLimit(2).minimumScaleFactor(0.85)
    }
    .multilineTextAlignment(.leading)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// The ring, what is left, and the macros (or the message of the last tap).
struct FoodHead: View {
  let entry: GlanceEntry

  var body: some View {
    let p = entry.palette
    let words = FuelWords(entry)
    let eaten = entry.fuel?.eaten ?? .zero
    let goal = entry.fuel?.goal ?? .zero
    HStack(spacing: 12) {
      Link(destination: Links.fuel) {
        HStack(spacing: 12) {
          Ring(part: words.part, color: p.kcal, track: p.track, line: 7) {
            Image(systemName: "fork.knife").font(.system(size: 17, weight: .semibold)).foregroundStyle(p.text)
          }
          .frame(width: 58, height: 58)
          VStack(alignment: .leading, spacing: 0) {
            Text(words.number).font(.display(30)).foregroundStyle(p.text).lineLimit(1).minimumScaleFactor(0.6)
              .contentTransition(.numericText())
            Text(words.caption).font(.label(13)).foregroundStyle(p.soft).lineLimit(1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      if let says = FoodSays(entry) {
        FoodMessage(says: says, p: p).frame(width: 148)
      } else if words.has {
        Link(destination: Links.fuel) {
          HStack(spacing: 10) {
            MacroColumn(name: "Protein", eaten: eaten.protein, goal: goal.protein, color: p.protein, p: p)
            MacroColumn(name: "Carbs", eaten: eaten.carb, goal: goal.carb, color: p.carbs, p: p)
            MacroColumn(name: "Fat", eaten: eaten.fat, goal: goal.fat, color: p.fat, p: p)
          }
        }
        .frame(width: 148)
      }
    }
    .frame(height: 58)
  }
}
