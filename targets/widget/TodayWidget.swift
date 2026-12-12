import SwiftUI
import WidgetKit

/// Training and food on one large tile: the sky with today's session on top,
/// the app's sheet with today's food below, the same shape as every screen.
struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "today", provider: GlanceProvider()) { entry in
      TodayLarge(entry: entry, words: TrainingWords(entry))
        .containerBackground(for: .widget) { Sky(p: entry.palette) }
        .widgetURL(TrainingWords(entry).url)
    }
    .configurationDisplayName("Your day")
    .description("Today's workout and today's food, together.")
    .supportedFamilies([.systemLarge])
    .contentMarginsDisabled()
  }
}

struct TodayLarge: View {
  let entry: GlanceEntry
  let words: TrainingWords

  var body: some View {
    let p = entry.palette
    let fuel = FuelWords(entry)
    let eaten = entry.fuel?.eaten ?? .zero
    let goal = entry.fuel?.goal ?? .zero
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        VStack(alignment: .leading, spacing: 5) {
          TrainingLabel(words: words, p: p)
          TrainingName(words: words, p: p, size: 34)
          TrainingLine(words: words, p: p)
          Spacer(minLength: 0)
          TrainingFoot(entry: entry, words: words, p: p)
        }
        .padding(.leading, 20).padding(.top, 20).padding(.bottom, 18)
        .frame(maxWidth: .infinity, alignment: .leading)
        FigureWindow(p: p, figure: entry.data?.training?.figure ?? "m", glow: words.glow, zoom: 1.5)
          .frame(width: 154)
          .padding(.trailing, 4)
      }
      VStack(spacing: 0) {
        Link(destination: Links.fuel) {
          HStack(spacing: 14) {
            Ring(part: fuel.part, color: p.kcal, track: p.track, line: 7) {
              Image(systemName: "fork.knife").font(.system(size: 17, weight: .semibold)).foregroundStyle(p.text)
            }
            .frame(width: 58, height: 58)
            VStack(alignment: .leading, spacing: 0) {
              Text(fuel.number).font(.display(30)).foregroundStyle(p.text).lineLimit(1).minimumScaleFactor(0.7)
              Text(fuel.caption).font(.label(13)).foregroundStyle(p.soft).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if fuel.has {
              HStack(spacing: 14) {
                MacroColumn(name: "Protein", eaten: eaten.protein, goal: goal.protein, color: p.protein, p: p)
                MacroColumn(name: "Carbs", eaten: eaten.carb, goal: goal.carb, color: p.carbs, p: p)
                MacroColumn(name: "Fat", eaten: eaten.fat, goal: goal.fat, color: p.fat, p: p)
              }
              .frame(width: 162)
            }
          }
        }
        Spacer(minLength: 0)
        Link(destination: Links.food) { FoodField(p: p) }
      }
      .padding(18)
      .frame(height: 158)
      .background(
        UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26, style: .continuous).fill(p.sheet)
      )
    }
  }
}
