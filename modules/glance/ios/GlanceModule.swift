import ActivityKit
import AVFAudio
import ExpoModulesCore
import UIKit
import WidgetKit

// The app's door to its widgets and its live workout card (lib/glance.ts).
//
// - Widgets: the app writes one JSON into the shared store and asks iOS to draw.
// - Card: the app starts, updates and ends it. JavaScript makes the content.
// - Buttons: a press on the card runs in this process (targets/widget/_shared/
//   WorkoutIntents.swift), saves an action, and posts a note. This module tells
//   JavaScript, and JavaScript answers with ack(id).
// - Food buttons on the widgets: the same way (FoodIntents.swift), with their own keys.
public class GlanceModule: Module {
  private static let group = "group.com.overload.tracker"
  private static let widgetsKey = "glance.widgets"
  private static let actionKey = "glance.action." // + id: one key for each press
  private static let afterLogKey = "glance.afterLog"
  private static let sessionKey = "glance.cardSession"
  private static let actionNote = Notification.Name("overload.glance.action")
  private static let ackNote = Notification.Name("overload.glance.ack")

  // Food buttons (targets/widget/_shared/WorkoutActivity.swift has the same names).
  private static let foodKey = "glance.food."
  private static let voiceKey = "glance.voice"
  private static let micKey = "glance.micOn"
  private static let foodNote = Notification.Name("overload.glance.food")
  private static let foodTakenNote = Notification.Name("overload.glance.foodTaken")
  private static let foodDoneNote = Notification.Name("overload.glance.foodDone")

  private var observers: [NSObjectProtocol] = []
  private var foodTask = UIBackgroundTaskIdentifier.invalid
  private var store: UserDefaults? { UserDefaults(suiteName: Self.group) }

  public func definition() -> ModuleDefinition {
    Name("Glance")
    Events("onAction", "onFood")

    OnCreate {
      let center = NotificationCenter.default
      self.observers = [
        center.addObserver(forName: Self.actionNote, object: nil, queue: nil) { [weak self] _ in
          self?.sendEvent("onAction", [:])
        },
        center.addObserver(forName: Self.foodNote, object: nil, queue: nil) { [weak self] _ in
          self?.takeFood()
        },
        // The person may have changed the mic or the live cards in Settings, or answered the app's own ask.
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { [weak self] _ in
          if self?.refreshMic() == true { WidgetCenter.shared.reloadAllTimelines() }
        },
      ]
      // iOS started the closed app for a press.
      if !self.pending(Self.foodKey).isEmpty { self.takeFood() }
    }

    OnDestroy {
      self.observers.forEach { NotificationCenter.default.removeObserver($0) }
    }

    /// Puts the given parts in the JSON the widgets read; null takes a part out. The rest stays,
    /// also what a widget's button changed a moment ago (FoodBox.edit, under the same lock).
    /// With nothing new it draws nothing: iOS limits how often widgets redraw.
    Function("mergeWidgets") { (json: String) in
      guard let store = self.store, let parts = Self.object(json) else { return }
      let mic = self.refreshMic()
      objc_sync_enter(WidgetCenter.shared)
      defer { objc_sync_exit(WidgetCenter.shared) }
      let old = Self.object(store.string(forKey: Self.widgetsKey)) ?? [:]
      var new = old
      for (key, value) in parts { new[key] = value is NSNull ? nil : value }
      guard mic || !(old as NSDictionary).isEqual(to: new) else { return }
      guard let data = try? JSONSerialization.data(withJSONObject: new), let text = String(data: data, encoding: .utf8) else { return }
      store.set(text, forKey: Self.widgetsKey)
      WidgetCenter.shared.reloadAllTimelines()
    }

    Function("getWidgets") { () -> String? in
      self.store?.string(forKey: Self.widgetsKey)
    }

    /// Our widgets that the person has on this phone, each as "fuel systemMedium".
    AsyncFunction("homeWidgets") { (promise: Promise) in
      WidgetCenter.shared.getCurrentConfigurations { found in
        promise.resolve((try? found.get())?.map { "\($0.kind) \($0.family)" })
      }
    }

    /// Starts or updates the card. False: iOS did not take it (not allowed, or
    /// the app is in the background with no card yet), so ask again later.
    AsyncFunction("syncCard") { (json: String, afterLog: String?) async -> Bool in
      guard #available(iOS 16.2, *) else { return false }
      self.store?.set(afterLog, forKey: Self.afterLogKey)
      return await self.syncCard(json)
    }

    AsyncFunction("endCard") { () async in
      self.store?.removeObject(forKey: Self.afterLogKey)
      for action in self.pending(Self.actionKey) { self.remove(Self.actionKey, action["id"]) }
      self.store?.removeObject(forKey: Self.sessionKey)
      guard #available(iOS 16.2, *) else { return }
      for card in Activity<WorkoutActivityAttributes>.activities {
        await card.end(nil, dismissalPolicy: .immediate)
      }
    }

    /// Button presses the app has not handled yet, oldest first.
    Function("pendingActions") { () -> [[String: Any]] in
      self.pending(Self.actionKey)
    }

    Function("ack") { (id: String) in
      self.remove(Self.actionKey, id)
      NotificationCenter.default.post(name: Self.ackNote, object: nil, userInfo: ["id": id])
    }

    /// Presses on the widgets' food buttons that the app has not handled yet, oldest first.
    Function("pendingFood") { () -> [[String: Any]] in
      self.pending(Self.foodKey)
    }

    Function("ackFood") { (id: String) in
      self.remove(Self.foodKey, id)
      if self.pending(Self.foodKey).isEmpty { self.endFoodTask() }
    }

    /// The answer to something said into the widget's mic. The widget's own
    /// message is already in the JSON; this frees the mic and tells the live card.
    Function("foodSaid") { (kind: String, text: String, sub: String) in
      self.store?.removeObject(forKey: Self.voiceKey)
      WidgetCenter.shared.reloadAllTimelines()
      NotificationCenter.default.post(name: Self.foodDoneNote, object: nil, userInfo: ["kind": kind, "text": text, "sub": sub])
    }
  }

  /// Holds background time, lets the button go, and wakes JavaScript.
  private func takeFood() {
    DispatchQueue.main.async {
      if self.foodTask == .invalid {
        self.foodTask = UIApplication.shared.beginBackgroundTask(withName: "food button") { [weak self] in self?.endFoodTask() }
      }
      let ids = self.pending(Self.foodKey).compactMap { $0["id"] as? String }
      NotificationCenter.default.post(name: Self.foodTakenNote, object: nil, userInfo: ["ids": ids])
      self.sendEvent("onFood", [:])
    }
  }

  private func endFoodTask() {
    DispatchQueue.main.async {
      guard self.foodTask != .invalid else { return }
      let task = self.foodTask
      self.foodTask = .invalid
      UIApplication.shared.endBackgroundTask(task)
    }
  }

  private static func object(_ json: String?) -> [String: Any]? {
    json?.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
  }

  /// Saves whether the widget's mic can start without the app on screen. True when that is new.
  private func refreshMic() -> Bool {
    guard #available(iOS 18.0, *), let store else { return false }
    let on = AVAudioApplication.shared.recordPermission == .granted && ActivityAuthorizationInfo().areActivitiesEnabled
    guard store.bool(forKey: Self.micKey) != on else { return false }
    store.set(on, forKey: Self.micKey)
    return true
  }

  private func pending(_ prefix: String) -> [[String: Any]] {
    (store?.dictionaryRepresentation() ?? [:])
      .filter { $0.key.hasPrefix(prefix) }
      .compactMap { $0.value as? [String: Any] }
      .sorted { ($0["at"] as? Double ?? 0) < ($1["at"] as? Double ?? 0) }
  }

  private func remove(_ prefix: String, _ id: Any?) {
    guard let id = id as? String else { return }
    store?.removeObject(forKey: prefix + id)
  }

  private struct Card: Decodable {
    var sessionId: String
    var workoutName: String
    var url: String
  }

  @available(iOS 16.2, *)
  private struct State: Decodable {
    var state: WorkoutActivityAttributes.ContentState
  }

  @available(iOS 16.2, *)
  private func syncCard(_ json: String) async -> Bool {
    guard let data = json.data(using: .utf8),
          let card = try? JSONDecoder().decode(Card.self, from: data),
          let state = try? JSONDecoder().decode(State.self, from: data).state else { return false }
    let stale = state.phase == "rest" ? state.restEnd.map { Date(timeIntervalSince1970: $0) } : nil
    let content = ActivityContent(state: state, staleDate: stale)

    var mine: Activity<WorkoutActivityAttributes>?
    for running in Activity<WorkoutActivityAttributes>.activities {
      let live = running.activityState == .active || running.activityState == .stale
      if mine == nil, live, running.attributes.sessionId == card.sessionId {
        mine = running
      } else if running.attributes.sessionId != card.sessionId {
        await running.end(nil, dismissalPolicy: .immediate)
      }
    }
    if let mine {
      await mine.update(content)
      return true
    }
    // This workout had a card and it is gone: the person swiped it away. Leave it so.
    // An app update also takes the card away, and installs at a new path: then it comes back.
    let shown = card.sessionId + " " + Bundle.main.bundlePath
    if store?.string(forKey: Self.sessionKey) == shown { return true }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
    do {
      _ = try Activity.request(
        attributes: WorkoutActivityAttributes(sessionId: card.sessionId, workoutName: card.workoutName, url: card.url),
        content: content
      )
      store?.set(shown, forKey: Self.sessionKey)
      return true
    } catch {
      return false
    }
  }
}
