import SwiftUI
import WidgetKit

@main
struct OverloadWidgets: WidgetBundle {
  var body: some Widget {
    TodayWidget()
    FuelWidget()
    TrainingWidget()
    WorkoutLiveActivity()
    FoodVoiceActivity()
  }
}
