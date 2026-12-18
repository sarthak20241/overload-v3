package com.overload.glance

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * The app's door to its widgets and its live workout card (lib/glance.ts): the same
 * functions as modules/glance/ios/GlanceModule.swift, plus three that only Android
 * has: setRestNote, canPin and pin.
 */
class GlanceModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("Glance")
    Events("onAction", "onFood")

    OnCreate { current = WeakReference(this@GlanceModule) }

    // The person may have changed the mic in Settings, or answered the app's own ask.
    OnActivityEntersBackground { if (micChanged()) Widgets.redraw(context) }

    /** Puts the given parts in the JSON the widgets read; null takes a part out. With nothing new it draws nothing. */
    Function("mergeWidgets") { json: String ->
      val parts = Store.parse(json) ?: return@Function
      val mic = micChanged()
      synchronized(Store.lock) {
        val old = Store.json(context, Store.WIDGETS) ?: JSONObject()
        val new = JSONObject(old.toString())
        for (key in parts.keys()) if (parts.isNull(key)) new.remove(key) else new.put(key, parts.get(key))
        if (!mic && Store.same(old, new)) return@Function
        Store.put(context, Store.WIDGETS to new.toString())
      }
      Widgets.redraw(context)
    }

    Function("getWidgets") { Store.get(context, Store.WIDGETS) }

    /** Our widgets on this phone, with Apple's names for the shapes: "fuel systemMedium". */
    AsyncFunction("homeWidgets") { Widgets.onHomeScreen(context) }

    AsyncFunction("canPin") { Widgets.canPin(context) }

    /** Asks the launcher to put the widget on the Home Screen; the person says yes in the launcher's own window. */
    AsyncFunction("pin") { kind: String -> Widgets.pin(context, kind) }

    /** False: Android does not show the card now (notifications are off), so ask again later. */
    AsyncFunction("syncCard") { json: String, afterLog: String? -> LiveCard.sync(context, json, afterLog) }

    AsyncFunction("endCard") { LiveCard.end(context) }

    AsyncFunction("setRestNote") { json: String? -> LiveCard.setRestNote(context, json) }

    Function("pendingActions") {
      Store.pending(context, Store.ACTION).map {
        mapOf("id" to it.text("id"), "kind" to it.text("kind"), "sessionId" to it.text("sessionId"), "setKey" to it.text("setKey"), "value" to it.optInt("value"), "at" to it.optDouble("at"))
      }
    }

    Function("taskDone") { run: String -> JsRunner.end(run); Unit }
    Function("ack") { id: String -> Store.put(context, Store.ACTION + id to null) }

    Function("pendingFood") {
      Store.pending(context, Store.FOOD).map {
        mapOf("id" to it.text("id"), "kind" to it.text("kind"), "payload" to it.text("payload"), "at" to it.optDouble("at"))
      }
    }

    Function("ackFood") { id: String -> Store.put(context, Store.FOOD + id to null) }

    /** The answer to something said into the widget's mic. The widget's own message is already in the JSON. */
    Function("foodSaid") { kind: String, text: String, sub: String ->
      Store.put(context, Store.VOICE to null)
      Widgets.redraw(context)
      FoodVoiceService.answer(kind, text, sub)
    }
  }

  /** Saves whether the widget's mic may start by itself. True when that is new. */
  private fun micChanged(): Boolean {
    val on = micAllowed(context)
    val prefs = Store.prefs(context)
    if (prefs.getBoolean(Store.MIC_ON, false) == on) return false
    prefs.edit().putBoolean(Store.MIC_ON, on).commit()
    return true
  }

  companion object {
    private var current = WeakReference<GlanceModule>(null)

    internal fun action() = tell("onAction")
    internal fun food() = tell("onFood")
    private fun tell(event: String) {
      try { current.get()?.sendEvent(event, emptyMap<String, Any>()) } catch (_: Exception) { /* The app's code is not up: JsRunner starts it. */ }
    }

    internal fun micAllowed(context: Context) =
      ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
  }
}
