import ActivityKit
import SwiftUI
import WidgetKit

/// On the Lock Screen and in the Dynamic Island while the widget's mic listens
/// and Drona AI writes the food down. It leaves by itself.
struct FoodVoiceActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: FoodVoiceAttributes.self) { context in
      let p = Palette.named(context.state.theme)
      VoiceLine(state: context.state, p: p)
        .padding(18)
        .activityBackgroundTint(p.sky[1])
        .activitySystemActionForegroundColor(p.text)
        .widgetURL(Links.url(context.state.phase))
    } dynamicIsland: { context in
      // The island is always black, so a light theme takes the dark colours there.
      let p = Palette.named(context.state.theme == "light" ? "dark" : context.state.theme)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.bottom) {
          VoiceLine(state: context.state, p: p).padding(.horizontal, 6).padding(.vertical, 8)
        }
      } compactLeading: {
        VoiceIcon(phase: context.state.phase, p: p, size: 16).padding(.leading, 2)
      } compactTrailing: {
        Text(short(context.state)).font(.system(size: 14, weight: .semibold)).foregroundStyle(p.text)
          .lineLimit(1).frame(maxWidth: 74)
      } minimal: {
        VoiceIcon(phase: context.state.phase, p: p, size: 15)
      }
      .widgetURL(Links.url(context.state.phase))
    }
  }

  private func short(_ state: FoodVoiceAttributes.ContentState) -> String {
    switch state.phase {
    case "listening": return "Listening"
    case "thinking": return "Writing"
    case "added": return "Added"
    default: return "Open"
    }
  }
}

private struct VoiceIcon: View {
  let phase: String
  let p: Palette
  let size: CGFloat

  var body: some View {
    Image(systemName: name).font(.system(size: size, weight: .semibold)).foregroundStyle(phase == "listening" ? Color(hex: 0xff5a52) : p.lit)
  }

  private var name: String {
    switch phase {
    case "listening": return "mic.fill"
    case "thinking": return "ellipsis"
    case "added": return "checkmark.circle.fill"
    default: return "exclamationmark.circle.fill"
    }
  }
}

private struct VoiceLine: View {
  let state: FoodVoiceAttributes.ContentState
  let p: Palette

  var body: some View {
    HStack(spacing: 14) {
      VoiceIcon(phase: state.phase, p: p, size: 21)
        .frame(width: 46, height: 46)
        .background(Circle().fill(p.track))
      VStack(alignment: .leading, spacing: 2) {
        Text(state.text).font(.display(19)).foregroundStyle(p.text).lineLimit(1).minimumScaleFactor(0.75)
        Text(state.sub).font(.label(14)).foregroundStyle(p.soft).lineLimit(1).minimumScaleFactor(0.8)
      }
      Spacer(minLength: 0)
      if state.phase == "listening", #available(iOS 18.0, *) {
        Button(intent: TalkFoodIntent(stop: true)) {
          Text("Done").font(.system(size: 16, weight: .bold)).foregroundStyle(p.onAccent)
            .padding(.horizontal, 20).frame(height: 44)
            .background(Capsule().fill(p.accent))
        }
        .buttonStyle(.plain)
      }
    }
  }
}

private extension Links {
  static func url(_ phase: String) -> URL { phase == "ask" ? said : fuel }
}
