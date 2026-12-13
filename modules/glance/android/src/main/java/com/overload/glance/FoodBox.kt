package com.overload.glance

import android.content.Context
import org.json.JSONObject
import java.time.LocalDate
import java.util.UUID
import kotlin.math.max

/**
 * Changes the numbers and the message on the food widgets between a tap and the diary,
 * and saves the tap for the app: FoodBox and FoodPress in targets/widget/_shared/FoodIntents.swift.
 */
internal object FoodBox {
  fun edit(context: Context, change: (JSONObject) -> Unit) = synchronized(Store.lock) {
    val box = Store.json(context, Store.WIDGETS) ?: JSONObject()
    change(box)
    Store.put(context, Store.WIDGETS to box.toString())
    Widgets.redraw(context)
  }

  /** True: this Undo was still on the widget, and now waits for the app. */
  fun undo(context: Context, undo: String): Boolean {
    var mine = false
    edit(context) { box ->
      val food = Store.parse(undo)
      if (food == null || box.optJSONObject("note")?.text("undo") != undo) return@edit
      mine = true
      box.remove("note")
      takeOff(food, box)
      save(context, "undo", undo)
    }
    return mine
  }

  fun save(context: Context, kind: String, payload: String) {
    val id = UUID.randomUUID().toString()
    Store.put(context, Store.FOOD + id to JSONObject().put("id", id).put("kind", kind).put("payload", payload).put("at", Store.now()).toString())
  }

  private fun takeOff(food: JSONObject, box: JSONObject) {
    val fuel = box.optJSONObject("fuel") ?: return
    val today = LocalDate.now().toString()
    // The saved numbers can be from a day before: a new day starts at zero.
    val old = if (fuel.text("day") == today) fuel.optJSONObject("eaten") else null
    val eaten = JSONObject()
    for (part in listOf("kcal", "protein", "carb", "fat")) eaten.put(part, max(0.0, (old?.number(part) ?: 0.0) - (food.number(part) ?: 0.0)))
    fuel.put("eaten", eaten).put("day", today)
  }

  /** The mic failed: the widget says why, and is free again. */
  fun say(context: Context, text: String, sub: String) {
    Store.put(context, Store.VOICE to null)
    edit(context) { it.put("note", JSONObject().put("kind", "failed").put("text", text).put("sub", sub).put("until", Store.now() + 20)) }
  }

  fun voicePhase(context: Context, phase: String) {
    Store.put(context, Store.VOICE to JSONObject().put("phase", phase).put("at", Store.now()).toString())
    edit(context) { it.remove("note") }
  }
}
