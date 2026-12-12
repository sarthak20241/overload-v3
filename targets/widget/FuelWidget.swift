import SwiftUI
import WidgetKit

struct FuelWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "fuel", provider: GlanceProvider()) { entry in
      FuelRoot(entry: entry)
    }
    .configurationDisplayName("Fuel")
    .description("Calories left today. Say what you ate, or tap a usual food.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    .contentMarginsDisabled()
  }
}

struct FuelRoot: View {
  @Environment(\.widgetFamily) private var family
  let entry: GlanceEntry

  var body: some View {
    switch family {
    case .systemMedium:
      FuelMedium(entry: entry).containerBackground(for: .widget) { Sky(p: entry.palette) }
    case .accessoryCircular:
      FuelCircle(entry: entry).containerBackground(for: .widget) { Color.clear }.widgetURL(Links.food)
    case .accessoryRectangular:
      FuelBar(entry: entry).containerBackground(for: .widget) { Color.clear }.widgetURL(Links.food)
    case .accessoryInline:
      Text(FuelWords(entry).inline).widgetURL(Links.food)
    default:
      FuelSmall(entry: entry).containerBackground(for: .widget) { Sky(p: entry.palette) }.widgetURL(Links.food)
    }
  }
}

/// The words and numbers of today's food, the same on every size.
struct FuelWords {
  let has: Bool
  let part: Double
  let number: String
  let caption: String
  let inline: String

  init(_ entry: GlanceEntry) {
    guard let fuel = entry.fuel else {
      has = false; part = 0; number = "Fuel"; caption = "Log your first meal"; inline = "Log your first meal"
      return
    }
    has = true
    let left = fuel.goal.kcal - fuel.eaten.kcal
    part = fuel.eaten.kcal / fuel.goal.kcal
    number = Fmt.whole(abs(left))
    caption = left >= 0 ? "kcal left" : "kcal over"
    inline = "\(number) \(caption)"
  }
}

struct FuelSmall: View {
  let entry: GlanceEntry

  var body: some View {
    let p = entry.palette
    let words = FuelWords(entry)
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top) {
        Ring(part: words.part, color: p.kcal, track: p.track, line: 7) {
          Image(systemName: "fork.knife").font(.system(size: 17, weight: .semibold)).foregroundStyle(p.text)
        }
        .frame(width: 58, height: 58)
        .accessibilityHidden(true)
        Spacer()
        if entry.data?.quick?.mic == true {
          MicCircle(entry: entry, size: 48)
        } else {
          Image(systemName: "plus")
            .font(.system(size: 16, weight: .bold))
            .foregroundStyle(p.onAccent)
            .frame(width: 36, height: 36)
            .background(Circle().fill(p.accent).widgetAccentable())
            .accessibilityLabel("Log food")
        }
      }
      Spacer(minLength: 0)
      if let says = FoodSays(entry) {
        FoodMessage(says: says, p: p, small: true)
      } else {
        Text(words.number)
          .font(.display(36)).foregroundStyle(p.text)
          .lineLimit(1).minimumScaleFactor(0.7)
          .contentTransition(.numericText())
        Text(words.caption).font(.label(14)).foregroundStyle(p.soft).lineLimit(1)
      }
    }
    .padding(16)
  }
}

struct FuelMedium: View {
  let entry: GlanceEntry

  var body: some View {
    VStack(spacing: 0) {
      FoodHead(entry: entry)
      Spacer(minLength: 0)
      FoodRow(entry: entry)
    }
    .padding(16)
  }
}

// MARK: - Lock Screen

struct FuelCircle: View {
  let entry: GlanceEntry

  var body: some View {
    let words = FuelWords(entry)
    Gauge(value: min(1, words.part)) {
      Image(systemName: "fork.knife")
    } currentValueLabel: {
      if words.has {
        Text(words.number).font(.system(size: 13, weight: .semibold, design: .rounded)).minimumScaleFactor(0.6)
      } else {
        Image(systemName: "plus")
      }
    }
    .gaugeStyle(.accessoryCircular)
    .widgetAccentable()
    .accessibilityLabel(words.has ? words.inline : words.caption)
  }
}

struct FuelBar: View {
  let entry: GlanceEntry

  var body: some View {
    let words = FuelWords(entry)
    VStack(alignment: .leading, spacing: 4) {
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text(words.number).font(.system(size: 20, weight: .bold)).widgetAccentable()
        Text(words.caption).font(.system(size: 13, weight: .medium)).opacity(0.8)
      }
      .lineLimit(1).minimumScaleFactor(0.8)
      Gauge(value: min(1, words.part)) { EmptyView() }.gaugeStyle(.accessoryLinearCapacity)
      if let fuel = entry.fuel {
        Text("\(Fmt.whole(max(0, fuel.goal.protein - fuel.eaten.protein))) g protein to go")
          .font(.system(size: 13, weight: .medium)).opacity(0.8).lineLimit(1).minimumScaleFactor(0.8)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}
