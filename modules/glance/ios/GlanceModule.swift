import ActivityKit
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
public class GlanceModule: Module {
  private static let group = "group.com.overload.tracker"
  private static let widgetsKey = "glance.widgets"
  private static let actionKey = "glance.action." // + id: one key for each press
  private static let afterLogKey = "glance.afterLog"
  private static let sessionKey = "glance.cardSession"
  private static let actionNote = Notification.Name("overload.glance.action")
  private static let ackNote = Notification.Name("overload.glance.ack")

  private var observer: NSObjectProtocol?
  private var store: UserDefaults? { UserDefaults(suiteName: Self.group) }

  public func definition() -> ModuleDefinition {
    Name("Glance")
    Events("onAction")

    OnCreate {
      self.observer = NotificationCenter.default.addObserver(forName: Self.actionNote, object: nil, queue: nil) { [weak self] _ in
        self?.sendEvent("onAction", [:])
      }
    }

    OnDestroy {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
    }

    // The same JSON again draws nothing: iOS limits how often widgets redraw.
    Function("setWidgets") { (json: String) in
      guard let store = self.store, store.string(forKey: Self.widgetsKey) != json else { return }
      store.set(json, forKey: Self.widgetsKey)
      WidgetCenter.shared.reloadAllTimelines()
    }

    Function("getWidgets") { () -> String? in
      self.store?.string(forKey: Self.widgetsKey)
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
      for action in self.pending() { self.remove(action["id"] as? String ?? "") }
      self.store?.removeObject(forKey: Self.sessionKey)
      guard #available(iOS 16.2, *) else { return }
      for card in Activity<WorkoutActivityAttributes>.activities {
        await card.end(nil, dismissalPolicy: .immediate)
      }
    }

    /// Button presses the app has not handled yet, oldest first.
    Function("pendingActions") { () -> [[String: Any]] in
      self.pending()
    }

    Function("ack") { (id: String) in
      self.remove(id)
      NotificationCenter.default.post(name: Self.ackNote, object: nil, userInfo: ["id": id])
    }
  }

  private func pending() -> [[String: Any]] {
    (store?.dictionaryRepresentation() ?? [:])
      .filter { $0.key.hasPrefix(Self.actionKey) }
      .compactMap { $0.value as? [String: Any] }
      .sorted { ($0["at"] as? Double ?? 0) < ($1["at"] as? Double ?? 0) }
  }

  private func remove(_ id: String) {
    store?.removeObject(forKey: Self.actionKey + id)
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
