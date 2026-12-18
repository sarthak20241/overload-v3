package com.overload.glance

import android.content.Context
import org.json.JSONObject
import java.text.NumberFormat
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.TextStyle
import java.time.temporal.WeekFields
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToLong

/** What the app last wrote (lib/widgetData.ts), read for this moment: GlanceEntry in targets/widget/GlanceData.swift. */
internal class Entry(val data: JSONObject?, val voice: String?, val micReady: Boolean, private val now: Double = Store.now()) {
  class Macros(val kcal: Double, val protein: Double, val carb: Double, val fat: Double)
  class Session(val kind: String, val title: String, val lead: String, val line: String, val glow: DoubleArray)
  class Live(val name: String, val startedAt: Double, val pausedElapsed: Double?, val url: String)
  class Note(val kind: String, val text: String, val sub: String, val undo: String?)
  class WeekDay(val letter: String, val trained: Boolean, val isToday: Boolean)

  val palette = Palette.named(data?.text("theme"))
  private val day: LocalDate = LocalDate.now()
  private val today = day.toString()

  private val quick = data?.optJSONObject("quick")
  val mic = quick?.optBoolean("mic") == true
  val camera = quick?.optBoolean("camera") == true

  val note: Note? = data?.optJSONObject("note")?.takeIf { voice == null && it.optDouble("until") > now }?.let {
    Note(it.text("kind"), it.text("text"), it.text("sub"), it.text("undo").ifEmpty { null })
  }

  private val fuel = data?.optJSONObject("fuel")
  /** The goal of today; null: no goal is known, so there are no numbers to show. */
  val goal: Macros? = fuel?.optJSONObject("goals")?.let { goals ->
    val on = if (goals.has(today)) today else goals.keys().asSequence().filter { it <= today }.maxOrNull()
    on?.let { goals.optJSONObject(it) }?.let(::macros)?.takeIf { it.kcal > 0 }
  }
  /** A new day starts at zero. */
  val eaten: Macros = fuel?.takeIf { it.text("day") == today }?.optJSONObject("eaten")?.let(::macros) ?: Macros(0.0, 0.0, 0.0, 0.0)

  private val training = data?.optJSONObject("training")
  val figure = training?.text("figure") ?: "m"
  /** The newest session saved for today or before. A finished one from an earlier day says nothing about today. */
  val session: Session? = training?.optJSONArray("sessions")?.let { list ->
    (0 until list.length()).map { list.getJSONObject(it) }.filter { it.text("day") <= today }.maxByOrNull { it.text("day") }
  }?.takeIf { it.text("day") == today || it.text("kind") in listOf("planned", "new") }?.let { s ->
    val glow = s.optJSONArray("glow")
    Session(s.text("kind"), s.text("title"), s.text("lead"), s.text("line"), DoubleArray(8) { glow?.optDouble(it, 0.0) ?: 0.0 })
  }
  val live: Live? = data?.optJSONObject("live")?.let { Live(it.text("name"), it.optDouble("startedAt"), it.number("pausedElapsed"), it.text("url")) }

  val week: List<WeekDay> = run {
    val trained = training?.optJSONArray("trained")?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } ?: emptySet()
    val first: DayOfWeek = WeekFields.of(Locale.getDefault()).firstDayOfWeek
    val start = day.minusDays(((day.dayOfWeek.value - first.value + 7) % 7).toLong())
    (0L..6L).map { start.plusDays(it) }.map {
      WeekDay(it.dayOfWeek.getDisplayName(TextStyle.NARROW_STANDALONE, Locale.getDefault()), it.toString() in trained, it == day)
    }
  }

  private fun macros(o: JSONObject) = Macros(o.number("kcal") ?: 0.0, o.number("protein") ?: 0.0, o.number("carb") ?: 0.0, o.number("fat") ?: 0.0)

  companion object {
    fun load(context: Context) = Entry(Store.json(context, Store.WIDGETS), Store.voicePhase(context), GlanceModule.micAllowed(context))
    fun whole(v: Double): String = NumberFormat.getIntegerInstance().format(v.roundToLong())
  }
}

/** The words and numbers of today's food, the same on every size. */
internal class FuelWords(e: Entry) {
  val has = e.goal != null
  private val left = (e.goal?.kcal ?: 0.0) - e.eaten.kcal
  val part = if (has) e.eaten.kcal / e.goal!!.kcal else 0.0
  val number = if (has) Entry.whole(abs(left)) else "Fuel"
  val caption = if (!has) "Log your first meal" else if (left >= 0) "kcal left" else "kcal over"
}

/** What the training widgets say: a live workout first, then today's session. */
internal class TrainingWords(e: Entry) {
  val live = e.live
  val label: String
  val title: String
  var line = ""
  var glow = e.session?.glow ?: DoubleArray(8)
  var button: String? = null
  var icon = ""
  var buttonUrl = Links.TODAY
  var url = Links.TODAY

  init {
    val s = e.session
    if (live != null) {
      label = if (live.pausedElapsed == null) "Training now" else "Paused"
      title = live.name
      button = "Back to it"; icon = "arrow"
      url = live.url.ifEmpty { Links.TODAY }
      buttonUrl = url
    } else if (s == null) {
      label = "Today"; title = "Ready to train?"; line = "Open Overload for today's session"
    } else {
      title = s.title
      line = s.line
      when (s.kind) {
        "complete" -> label = "Done today"
        "rest" -> label = "Today"
        "new" -> { label = "Today"; button = "Build it"; icon = "arrow" }
        else -> { label = if (s.lead.isEmpty()) "Today" else "Today · ${s.lead}"; button = "Start"; icon = "play"; buttonUrl = Links.START }
      }
    }
  }

  /** The small tile has room for one part: "Day 2", not "Today · Day 2", and for one short word beside the head. */
  val shortLabel = if (live != null) (if (live.pausedElapsed == null) "Now" else "Paused") else if (label == "Done today") "Done" else label.substringAfterLast(" · ")
}

/** What the last tap did, or what the mic does now. */
internal class FoodSays(val text: String, val sub: String, val undo: String? = null, val url: String? = null) {
  companion object {
    fun of(e: Entry): FoodSays? = when (e.voice) {
      "listening" -> FoodSays("Listening", "Say what you ate")
      "thinking" -> FoodSays("One moment", "Writing it down")
      else -> e.note?.let { n ->
        FoodSays(n.text, n.sub, n.undo, when (n.kind) { "ask" -> Links.SAID; "failed" -> if (e.micReady) Links.FOOD else Links.MIC; else -> null })
      }
    }
  }
}
