package com.overload.glance

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * What the app, its widgets and the live card share. The same names as GlanceStore in
 * targets/widget/_shared/WorkoutActivity.swift; here it is one preferences file, because
 * all of it runs in the app's own process.
 */
internal object Store {
  const val WIDGETS = "glance.widgets"
  /** + id: one key for each press on the live card. */
  const val ACTION = "glance.action."
  /** What the card shows right after "log", made by the app ahead of time. */
  const val AFTER_LOG = "glance.afterLog"
  /** + id: one key for each press on a food button of a widget. */
  const val FOOD = "glance.food."
  /** What the widget's mic does now: {phase: "listening" | "thinking", at: seconds since 1970}. */
  const val VOICE = "glance.voice"
  const val MIC_ON = "glance.micOn"

  /** The card as it stands in the notification: {sessionId, workoutName, url, state}. */
  const val CARD = "glance.card"
  /** The session whose card the person swiped away. */
  const val CARD_GONE = "glance.cardGone"
  /** The words of "Rest is over" (lib/workoutGlance restOverNote): {atMs, title, body}. */
  const val REST_NOTE = "glance.restNote"

  /** Presses, the app and the clock all change the same values: one at a time. */
  val lock = Any()

  fun prefs(context: Context): SharedPreferences =
    context.applicationContext.getSharedPreferences("overload.glance", Context.MODE_PRIVATE)

  fun get(context: Context, key: String): String? = prefs(context).getString(key, null)

  fun json(context: Context, key: String): JSONObject? = parse(get(context, key))

  /** Null takes the key out. On the disk before this returns: Android can end the process at any moment. */
  fun put(context: Context, vararg values: Pair<String, String?>) {
    prefs(context).edit().apply { values.forEach { (k, v) -> if (v == null) remove(k) else putString(k, v) } }.commit()
  }

  fun parse(text: String?): JSONObject? = try { text?.let { JSONObject(it) } } catch (_: Exception) { null }

  /** Presses the app has not handled yet, oldest first. */
  fun pending(context: Context, prefix: String): List<JSONObject> =
    prefs(context).all.filterKeys { it.startsWith(prefix) }.values
      .mapNotNull { parse(it as? String) }.sortedBy { it.optDouble("at") }

  fun now(): Double = System.currentTimeMillis() / 1000.0

  /** Null when the mic is free, also when an older run never came back. */
  fun voicePhase(context: Context): String? =
    json(context, VOICE)?.takeIf { now() - it.optDouble("at") < VOICE_SECONDS }?.optString("phase")

  const val VOICE_SECONDS = 65.0

  /** The same content, also with the keys in another order or 5 written as 5.0. */
  fun same(a: Any?, b: Any?): Boolean = when {
    a is JSONObject && b is JSONObject -> a.length() == b.length() && a.keys().asSequence().all { b.has(it) && same(a.get(it), b.get(it)) }
    a is JSONArray && b is JSONArray -> a.length() == b.length() && (0 until a.length()).all { same(a.get(it), b.get(it)) }
    a is Number && b is Number -> a.toDouble() == b.toDouble()
    else -> a == b
  }
}

/** optString gives the word "null" for a JSON null. */
internal fun JSONObject.text(key: String): String = if (isNull(key)) "" else optString(key)
internal fun JSONObject.number(key: String): Double? = if (isNull(key)) null else optDouble(key).takeUnless { it.isNaN() }
