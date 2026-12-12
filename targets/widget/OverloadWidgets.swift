import SwiftUI
import WidgetKit

@main
struct OverloadWidgets: WidgetBundle {
  var body: some Widget {
    // First: on iOS 18+ a long press on the app's icon turns it into this one.
    FuelWidget()
    TodayWidget()
    TrainingWidget()
    WorkoutLiveActivity()
    FoodVoiceActivity()
  }
}
