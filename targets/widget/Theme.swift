import SwiftUI
import WidgetKit

// The app's colours (constants/theme.ts), for the theme picked in the app.

extension Color {
  init(hex: UInt32, opacity: Double = 1) {
    self.init(
      .sRGB,
      red: Double((hex >> 16) & 0xff) / 255,
      green: Double((hex >> 8) & 0xff) / 255,
      blue: Double(hex & 0xff) / 255,
      opacity: opacity
    )
  }
}

struct Palette {
  var sky: [Color]
  /// The app's page under the sky.
  var sheet: Color
  var text: Color
  var soft: Color
  /// Empty part of a ring or a bar, and quiet buttons.
  var track: Color
  var accent: Color
  var onAccent: Color
  var body: Color
  var lit: Color
  var kcal: Color
  var protein: Color
  var carbs: Color
  var fat: Color

  static let dark = Palette(
    sky: [Color(hex: 0x0c1018), Color(hex: 0x171c2a), Color(hex: 0x232838)],
    sheet: Color(hex: 0x000000),
    text: .white, soft: Color(hex: 0xa0a0a8), track: .white.opacity(0.11),
    accent: .white, onAccent: Color(hex: 0x0b0b0c),
    body: Color(hex: 0x9fb6e6), lit: Color(hex: 0x8f7dff),
    kcal: Color(hex: 0x6f96e6), protein: Color(hex: 0xe0876b), carbs: Color(hex: 0x52b9ae), fat: Color(hex: 0xd4a73c)
  )

  static let light = Palette(
    sky: [Color(hex: 0xc9d9f2), Color(hex: 0xe8e6f3), Color(hex: 0xf6e4d8)],
    sheet: Color(hex: 0xf6f6f4),
    text: Color(hex: 0x1a1a1a), soft: Color(hex: 0x645d58), track: .black.opacity(0.08),
    accent: Color(hex: 0x111112), onAccent: .white,
    body: Color(hex: 0x8a8a93), lit: Color(hex: 0x3b5bdb),
    kcal: Color(hex: 0x2b50a0), protein: Color(hex: 0xbf4d34), carbs: Color(hex: 0x2c8a80), fat: Color(hex: 0x9e7b1f)
  )

  static let volt = Palette(
    sky: [Color(hex: 0x4a2fff), Color(hex: 0x2f1cc4), Color(hex: 0x1a1270)],
    sheet: Color(hex: 0x06070b),
    text: .white, soft: Color(hex: 0xdcdcf5), track: .white.opacity(0.16),
    accent: Color(hex: 0xeeff00), onAccent: Color(hex: 0x0a0c10),
    body: Color(hex: 0xb9b4ff), lit: Color(hex: 0xe0f2ff),
    kcal: Color(hex: 0xb4a9ff), protein: Color(hex: 0xeeff00), carbs: Color(hex: 0x5ad1ff), fat: Color(hex: 0xff9d5c)
  )

  static func named(_ name: String?) -> Palette {
    switch name {
    case "light": return .light
    case "volt": return .volt
    default: return .dark
    }
  }
}

extension Font {
  /// The app's display face, for names and numbers.
  static func display(_ size: CGFloat) -> Font { .custom("SpaceGrotesk-Bold", fixedSize: size) }
  static func label(_ size: CGFloat, _ weight: Font.Weight = .medium) -> Font { .system(size: size, weight: weight) }
}

struct Sky: View {
  let p: Palette
  var body: some View {
    LinearGradient(colors: p.sky, startPoint: .top, endPoint: .bottom)
  }
}
