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
        FoodHead(entry: entry)
        Spacer(minLength: 0)
        FoodRow(entry: entry)
      }
      .padding(18)
      .frame(height: 158)
      .background(
        UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26, style: .continuous).fill(p.sheet)
      )
    }
  }
}
