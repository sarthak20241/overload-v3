package com.overload.glance

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import androidx.core.graphics.PathParser
import androidx.core.graphics.createBitmap
import androidx.core.graphics.withSave
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal enum class Shape { FUEL_SMALL, FUEL_WIDE, TRAINING_SMALL, TRAINING_WIDE, TODAY }

/** A place to tap. `round`: the touch light follows a pill or a circle. */
internal class Zone(val box: RectF, val tap: Tap, val says: String, val round: Boolean = true)

internal sealed class Tap {
  class Open(val url: String) : Tap()
  class Undo(val undo: String) : Tap()
  object Talk : Tap()
}

/** The clock of a running workout: a real clock view, because a picture stands still. */
internal class Clock(val x: Float, val y: Float, val size: Float, val color: Int, val startedAt: Double)

internal class Drawn(val picture: Bitmap, val zones: List<Zone>, val clock: Clock?, val tap: String, val says: String)

/**
 * Draws a widget as one picture, to the same measures as the SwiftUI code in
 * targets/widget (FuelWidget, TrainingWidget, TodayWidget, Parts, FoodButtons). One
 * picture, because a widget's own text views can have neither our typeface nor a fixed
 * size: with big text they break. TalkBack reads `says`.
 *
 * Measures are in points. One point is `unit` pixels: a little more on a big widget.
 */
internal class WidgetArt private constructor(private val context: Context, private val e: Entry, width: Int, height: Int, private val unit: Float) {
  private val w = width / unit
  private val h = height / unit
  private val p = e.palette
  private val bitmap = createBitmap(width, height)
  private val c = Canvas(bitmap).apply { scale(unit, unit) }
  private val zones = mutableListOf<Zone>()
  private var clock: Clock? = null
  private val fuel = FuelWords(e)
  private val training = TrainingWords(e)
  private val says = FoodSays.of(e)

  companion object {
    /** `dp`: the size the launcher gives. */
    fun draw(context: Context, shape: Shape, e: Entry, widthDp: Float, heightDp: Float): Drawn {
      val density = context.resources.displayMetrics.density
      // The size of the same widget on an iPhone: ours grows and shrinks from there.
      val k = when (shape) {
        Shape.FUEL_SMALL, Shape.TRAINING_SMALL -> min(widthDp / 158, heightDp / 152).coerceIn(0.6f, 1.25f)
        Shape.FUEL_WIDE, Shape.TRAINING_WIDE -> min(widthDp / 329, heightDp / 150).coerceIn(0.6f, 1.2f)
        Shape.TODAY -> min(widthDp / 329, heightDp / 340).coerceIn(0.6f, 1.2f)
      }
      val art = WidgetArt(context, e, max(1, (widthDp * density).roundToInt()), max(1, (heightDp * density).roundToInt()), density * k)
      return art.make(shape)
    }

    private val faces = HashMap<String, Typeface>()
    private val bodies = HashMap<String, Bitmap?>()
  }

  private fun make(shape: Shape): Drawn {
    sky()
    val trains = "${training.label}. ${training.title}. ${training.line}"
    val eats = "${fuel.number} ${fuel.caption}" + (says?.let { ". ${it.text}. ${it.sub}" } ?: "")
    val (tap, read) = when (shape) {
      Shape.FUEL_SMALL -> { fuelSmall(); Links.FOOD to eats }
      Shape.FUEL_WIDE -> { foodHead(16f, 16f, w - 32); foodRow(16f, h - 60, w - 32); Links.FUEL to eats + macroWords() }
      Shape.TRAINING_SMALL -> { trainingSmall(); training.url to trains }
      Shape.TRAINING_WIDE -> { trainingWide(); training.url to trains }
      Shape.TODAY -> { today(); training.url to "$trains. $eats" + macroWords() }
    }
    return Drawn(bitmap, zones, clock, tap, read)
  }

  private fun macroWords() = e.goal?.let {
    ". Protein ${Entry.whole(e.eaten.protein)} of ${Entry.whole(it.protein)} grams, carbs ${Entry.whole(e.eaten.carb)} of ${Entry.whole(it.carb)}, fat ${Entry.whole(e.eaten.fat)} of ${Entry.whole(it.fat)}"
  } ?: ""

  // ── Food ───────────────────────────────────────────────────────────────────

  private fun fuelSmall() {
    ring(16f, 16f, 58f)
    if (e.mic) mic(w - 16 - 48, 16f, 48f)
    else {
      circle(w - 16 - 18, 34f, 18f, p.accent)
      icon(PLUS, w - 16 - 18, 34f, 20f, p.onAccent)
    }
    if (says != null) {
      message(says, 16f, 0f, w - 32, small = true, bottom = h - 16)
    } else {
      val caption = line(fuel.caption, 14f, 500, p.soft, w - 32)
      val number = line(fuel.number, 36f, 0, p.text, w - 32, 0.7f)
      put(caption, 16f, h - 16 - caption.height)
      put(number, 16f, h - 16 - caption.height - number.height)
    }
  }

  /** The ring, what is left, and the macros (or the message of the last tap). 58 high. */
  private fun foodHead(x: Float, y: Float, width: Float) {
    ring(x, y, 58f)
    val right = if (says != null || fuel.has) 148f else 0f
    val room = width - 58 - 12 - (if (right > 0) right + 12 else 0f)
    val number = line(fuel.number, 30f, 0, p.text, room, 0.6f)
    val caption = line(fuel.caption, 13f, 500, p.soft, room, 0.8f)
    val top = y + (58 - number.height - caption.height) / 2
    put(number, x + 70, top)
    put(caption, x + 70, top + number.height)
    zone(x, y, width - (if (right > 0) right + 12 else 0f), 58f, Tap.Open(Links.FUEL), "${fuel.number} ${fuel.caption}")
    val at = x + width - right
    if (says != null) {
      message(says, at, y, right, small = false, height = 58f)
    } else if (e.goal != null) {
      val each = (right - 20) / 3
      macro("Protein", e.eaten.protein, e.goal.protein, p.protein, at, y, each)
      macro("Carbs", e.eaten.carb, e.goal.carb, p.carbs, at + each + 10, y, each)
      macro("Fat", e.eaten.fat, e.goal.fat, p.fat, at + 2 * (each + 10), y, each)
    }
  }

  private fun macro(name: String, eaten: Double, goal: Double, color: Int, x: Float, y: Float, width: Float) {
    val title = line(name, 12f, 500, p.soft, width, 0.8f)
    val number = line(Entry.whole(eaten), 17f, 0, p.text, width - 9, 0.7f)
    val top = y + (58 - title.height - number.height - 12 - 5) / 2
    put(title, x, top)
    val base = top + title.height + 5
    put(number, x, base)
    val g = line("g", 11f, 500, p.soft, 12f)
    put(g, x + number.getLineWidth(0) + 1.5f, base + number.getLineBaseline(0) - g.getLineBaseline(0))
    val bar = base + number.height + 5
    pill(x, bar, width, 5f, p.track)
    if (goal > 0 && eaten > 0) pill(x, bar, max(5f, width * min(1.0, eaten / goal).toFloat()), 5f, color)
  }

  /** The row at the foot of a food widget: the mic (or "Log food"), and the camera. 44 high. */
  private fun foodRow(x: Float, y: Float, width: Float) {
    val wide = if (e.camera) width - 52 else width
    if (e.mic) {
      val on = e.voice == "listening"
      val busy = e.voice == "thinking"
      val text = if (on) "Stop" else if (busy) "One moment" else "Say what you ate"
      val ink = if (on) WHITE else if (busy) p.text else p.onAccent
      pill(x, y, wide, 44f, if (on) Palette.STOP else if (busy) p.track else p.accent)
      iconAndText(if (on) STOP else if (busy) DOTS else MIC, 20f, text, 15f, ink, x, y, wide, 44f)
      zone(x, y, wide, 44f, talk(), if (on) "Stop" else text)
    } else {
      pill(x, y, wide, 44f, p.accent)
      iconAndText(PLUS, 19f, "Log food", 15f, p.onAccent, x, y, wide, 44f)
      zone(x, y, wide, 44f, Tap.Open(Links.FOOD), "Log food")
    }
    if (e.camera) {
      circle(x + width - 22, y + 22, 22f, p.track)
      icon(CAMERA, x + width - 22, y + 22, 21f, p.text)
      zone(x + width - 44, y, 44f, 44f, Tap.Open(Links.CAMERA), "Take a picture of your meal")
    }
  }

  /** The mic starts right here; where it is not allowed yet, it opens the app with the mic on. */
  private fun talk() = if (e.micReady) Tap.Talk else Tap.Open(Links.MIC)

  private fun mic(x: Float, y: Float, size: Float) {
    val r = size / 2
    when (e.voice) {
      "listening" -> {
        circle(x + r, y + r, r, (Palette.STOP and 0xffffff) or (56 shl 24))
        c.drawCircle(x + r, y + r, r - 1, stroke(Palette.STOP, 2f))
        val s = size * 0.16f
        c.drawRoundRect(x + r - s, y + r - s, x + r + s, y + r + s, 3.5f, 3.5f, fill(Palette.STOP))
      }
      "thinking" -> { circle(x + r, y + r, r, p.track); icon(DOTS, x + r, y + r, size * 0.5f, p.text) }
      else -> { circle(x + r, y + r, r, p.accent); icon(MIC, x + r, y + r, size * 0.5f, p.onAccent) }
    }
    zone(x, y, size, size, talk(), when (e.voice) { "listening" -> "Stop"; "thinking" -> "One moment"; else -> "Say what you ate" })
  }

  private fun message(m: FoodSays, x: Float, y: Float, width: Float, small: Boolean, height: Float = 0f, bottom: Float = 0f) {
    val room = width - if (m.undo != null) 46 else 0
    val text = lines(m.text, if (small) 16f else 15f, 600, p.text, room, 2, 0.85f)
    val sub = lines(m.sub, 13f, 500, p.soft, room, if (small) 2 else max(1, 3 - text.lineCount), 0.85f)
    val tall = text.height + 2 + sub.height
    val top = if (bottom > 0) bottom - tall else y + (height - tall) / 2
    put(text, x, top)
    put(sub, x, top + text.height + 2)
    m.url?.let { zone(x, top, room, tall.toFloat(), Tap.Open(it), "${m.text}. ${m.sub}", round = false) }
    if (m.undo != null) {
      val (cx, cy) = x + width - 18 to top + tall / 2
      circle(cx, cy, 18f, p.track)
      icon(UNDO, cx, cy, 19f, p.text)
      zone(cx - 22, cy - 22, 44f, 44f, Tap.Undo(m.undo), "Take it off again")
    }
  }

  // ── Workout ────────────────────────────────────────────────────────────────

  private fun trainingSmall() {
    figure(w - 128 + 20, 0f, 128f, h, 1.32f, 0.34f)
    // The name stands on the body's lower half: the sky comes back under it.
    val s = p.sky[2]
    val clear = s and 0xffffff
    c.drawRect(0f, 0f, w, h, Paint().apply {
      shader = LinearGradient(0f, 0f, 0f, h, intArrayOf(clear, clear, clear or (219 shl 24), s), floatArrayOf(0f, 0.34f, 0.68f, 1f), Shader.TileMode.CLAMP)
    })
    label(training.shortLabel, 16f, 16f, w - 32)
    val name = name(27f, w - 32)
    val below = if (training.live != null) 28f else 0f
    put(name, 16f, h - 16 - below - name.height)
    if (training.live != null) time(16f, h - 16 - 26, 22f)
  }

  private fun trainingWide() {
    figure(w - 6 - 142, 0f, 142f, h, 1.5f, 0.5f)
    column(18f, 16f, w - 148 - 18, h - 32, 28f, 17f, 3f)
  }

  /** Label, name, line, and at the foot the main button, or the week when there is nothing to start. */
  private fun column(x: Float, y: Float, width: Float, height: Float, size: Float, clockSize: Float, gap: Float) {
    val label = label(training.label, x, y, width)
    val name = name(size, width)
    put(name, x, y + label + gap)
    val at = y + label + gap + name.height + gap
    val foot = if (training.button != null) 38f else 27f
    // A name on two lines takes the place of the small line under it.
    val room = y + height - foot - 4 - at
    if (training.live != null) {
      if (room >= clockSize * 1.2f) time(x, at, clockSize)
    } else if (training.line.isNotEmpty()) {
      val line = lines(training.line, 13f, 500, p.soft, width, 2, 1f)
      if (line.height <= room) put(line, x, at)
    }
    val end = y + height
    training.button?.let { text ->
      val wide = 18 + 16 + 7 + line(text, 15f, 600, p.onAccent, width).getLineWidth(0) + 18
      pill(x, end - 38, wide, 38f, p.accent)
      iconAndText(if (training.icon == "play") PLAY else ARROW, 17f, text, 15f, p.onAccent, x, end - 38, wide, 38f)
      zone(x, end - 38, wide, 38f, Tap.Open(training.buttonUrl), text)
    } ?: week(x, end - 27, min(168f, width))
  }

  private fun label(text: String, x: Float, y: Float, width: Float): Float {
    var left = x
    val label = line(text, 13f, 500, p.soft, width - 18, 0.8f)
    val middle = y + label.height / 2f
    if (training.label == "Done today") { icon(DONE, x + 7, middle, 17f, p.lit); left += 19 }
    if (training.live != null && training.live.pausedElapsed == null) { circle(x + 3.5f, middle, 3.5f, Palette.LIVE); left += 12 }
    put(label, left, y)
    return label.height.toFloat()
  }

  /** Long names step down a size, so a word never breaks. */
  private fun name(size: Float, width: Float): StaticLayout {
    val longest = training.title.split(" ").maxOf { it.length }
    val start = when {
      longest > 10 || training.title.length > 16 -> size * 0.74f
      longest > 7 || training.title.length > 9 -> size * 0.85f
      else -> size
    }
    return lines(training.title, start, 0, p.text, width, 2, 0.6f)
  }

  private fun time(x: Float, y: Float, size: Float) {
    val live = training.live ?: return
    if (live.pausedElapsed != null) put(line(LiveCard.clock(live.pausedElapsed), size, 0, p.text, 120f), x, y)
    else clock = Clock(x * unit, y * unit, size * unit, p.text, live.startedAt)
  }

  private fun week(x: Float, y: Float, width: Float) {
    val step = (width - 11) / 6
    e.week.forEachIndexed { i, day ->
      val cx = x + 5.5f + i * step
      val letter = line(day.letter, 11f, if (day.isToday) 700 else 500, if (day.isToday) p.text else p.soft, 20f)
      put(letter, cx - letter.getLineWidth(0) / 2, y)
      val cy = y + 22.5f
      when {
        day.trained -> circle(cx, cy, 4.5f, p.lit)
        day.isToday -> c.drawCircle(cx, cy, 3.75f, stroke((p.text and 0xffffff) or (179 shl 24), 1.5f))
        else -> circle(cx, cy, 4.5f, p.track)
      }
    }
  }

  // ── Both ───────────────────────────────────────────────────────────────────

  private fun today() {
    val sheet = 158f
    val top = h - sheet
    figure(w - 4 - 154, 0f, 154f, top, 1.5f, 0.5f)
    column(20f, 20f, w - 158 - 20, top - 38, 34f, 22f, 5f)
    c.drawPath(Path().apply { addRoundRect(0f, top, w, h + 30, floatArrayOf(26f, 26f, 26f, 26f, 0f, 0f, 0f, 0f), Path.Direction.CW) }, fill(p.sheet))
    foodHead(18f, top + 18, w - 36)
    foodRow(18f, h - 18 - 44, w - 36)
  }

  // ── Parts ──────────────────────────────────────────────────────────────────

  private fun sky() = c.drawRect(0f, 0f, w, h, Paint().apply {
    isDither = true
    shader = LinearGradient(0f, 0f, 0f, h, p.sky, null, Shader.TileMode.CLAMP)
  })

  private fun ring(x: Float, y: Float, size: Float) {
    val box = RectF(x + 7, y + 7, x + size - 7, y + size - 7)
    c.drawOval(box, stroke(p.track, 7f))
    if (fuel.part > 0) c.drawArc(box, -90f, 360 * min(1.0, max(0.004, fuel.part)).toFloat(), false, stroke(p.kcal, 7f).apply { strokeCap = Paint.Cap.ROUND })
    icon(FOOD, x + size / 2, y + size / 2, 21f, p.text)
  }

  /** The body of the app's dashboard with the trained areas lit: Figure and FigureWindow in Parts.swift. */
  private fun figure(x: Float, y: Float, width: Float, height: Float, zoom: Float, aim: Float) {
    val glow = training.glow
    val on = { names: List<String> -> AREAS.indices.sumOf { if (AREAS[it] in names) glow[it] else 0.0 } }
    val back = on(listOf("back", "glutes", "calves")) > on(listOf("chest", "core", "shoulders")) + 0.4 * on(listOf("legs"))
    val total = glow.sum()
    val focus = if (total > 0) AREAS.indices.sumOf { HEIGHTS[it] * glow[it] } / total else 0.36
    val tall = height * zoom
    // Never show above the head or under the feet.
    val top = min(0f, max(height - tall, (height * aim - tall * focus).toFloat()))
    val fadeIn = if (top < -tall * 0.04f) 0.26f else 0.02f
    val wide = tall * 850 / 1100
    val box = RectF(x + width / 2 - wide / 2, y + top, x + width / 2 + wide / 2, y + top + tall)
    val name = "body-${if (e.figure == "f") "f" else "m"}-${if (back) "back" else "front"}"
    val window = RectF(x - 40, y, x + width + 40, y + height)
    c.withSave {
      c.clipRect(window)
      c.saveLayer(window, null)
      fun part(file: String, color: Int, strength: Double) {
        val image = body(file) ?: return
        c.drawBitmap(image, null, box, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG).apply {
          colorFilter = PorterDuffColorFilter(color, PorterDuff.Mode.SRC_IN)
          alpha = (255 * strength).roundToInt()
        })
      }
      part(name, p.body, 1.0)
      AREAS.forEachIndexed { i, area -> if (glow[i] > 0) part("$name-$area", p.lit, 0.35 + 0.65 * min(1.0, glow[i])) }
      c.drawRect(window, Paint().apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
        shader = LinearGradient(0f, y, 0f, y + height, intArrayOf(0, BLACK, BLACK, 0), floatArrayOf(0f, fadeIn, 0.72f, 1f), Shader.TileMode.CLAMP)
      })
      c.restore()
    }
  }

  private fun body(name: String): Bitmap? = synchronized(bodies) {
    bodies.getOrPut(name) {
      try { context.assets.open("$name.imageset/$name.png").use { BitmapFactory.decodeStream(it) } } catch (_: Exception) { null } // This side does not show that area.
    }
  }

  private fun circle(x: Float, y: Float, r: Float, color: Int) = c.drawCircle(x, y, r, fill(color))
  private fun pill(x: Float, y: Float, width: Float, height: Float, color: Int) = c.drawRoundRect(x, y, x + width, y + height, height / 2, height / 2, fill(color))
  private fun fill(color: Int) = Paint(Paint.ANTI_ALIAS_FLAG).also { it.color = color }
  private fun stroke(color: Int, width: Float) = fill(color).apply { style = Paint.Style.STROKE; strokeWidth = width }

  private fun icon(path: String, x: Float, y: Float, size: Float, color: Int) {
    val shape = PathParser.createPathFromPathData(path) ?: return
    shape.transform(Matrix().apply { setScale(size / 24, size / 24); postTranslate(x - size / 2, y - size / 2) })
    c.drawPath(shape, fill(color))
  }

  private fun iconAndText(path: String, size: Float, text: String, textSize: Float, color: Int, x: Float, y: Float, width: Float, height: Float) {
    val words = line(text, textSize, 600, color, width - size - 7 - 24, 0.8f)
    val left = x + (width - size - 7 - words.getLineWidth(0)) / 2
    icon(path, left + size / 2, y + height / 2, size, color)
    put(words, left + size + 7, y + (height - words.height) / 2)
  }

  private fun zone(x: Float, y: Float, width: Float, height: Float, tap: Tap, says: String, round: Boolean = true) {
    zones += Zone(RectF(x * unit, y * unit, (x + width) * unit, (y + height) * unit), tap, says, round)
  }

  // ── Words ──────────────────────────────────────────────────────────────────

  private fun line(text: String, size: Float, weight: Int, color: Int, width: Float, least: Float = 1f) = lines(text, size, weight, color, width, 1, least)

  /** Text in at most `most` lines. It gets smaller, down to `least`, before it is cut. Weight 0: our display face. */
  private fun lines(text: String, size: Float, weight: Int, color: Int, width: Float, most: Int, least: Float): StaticLayout {
    var now = size
    while (true) {
      val paint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply { this.color = color; textSize = now; typeface = face(weight); isLinearText = true }
      val fits = text.split(" ").all { paint.measureText(it) <= width } &&
        StaticLayout.Builder.obtain(text, 0, text.length, paint, max(1, width.toInt())).setIncludePad(false).build().lineCount <= most
      if (fits || now <= size * least + 0.01f) {
        return StaticLayout.Builder.obtain(text, 0, text.length, paint, max(1, width.toInt()))
          .setIncludePad(false).setMaxLines(most).setEllipsize(TextUtils.TruncateAt.END).setAlignment(Layout.Alignment.ALIGN_NORMAL)
          .setLineSpacing(0f, if (weight == 0) 0.92f else 1f).build()
      }
      now = max(size * least, now - 0.5f)
    }
  }

  private fun put(text: StaticLayout, x: Float, y: Float) = c.withSave { translate(x, y); text.draw(this) }

  private fun face(weight: Int): Typeface = synchronized(faces) {
    faces.getOrPut("$weight") {
      when {
        weight == 0 -> Typeface.createFromAsset(context.assets, "SpaceGrotesk_700Bold.ttf")
        Build.VERSION.SDK_INT >= 28 -> Typeface.create(Typeface.SANS_SERIF, weight, false)
        weight >= 600 -> Typeface.DEFAULT_BOLD
        else -> Typeface.create("sans-serif-medium", Typeface.NORMAL)
      }
    }
  }
}

private const val WHITE = -1
private const val BLACK = 0xff shl 24
private val AREAS = listOf("chest", "back", "shoulders", "arms", "core", "glutes", "legs", "calves")
private val HEIGHTS = doubleArrayOf(0.29, 0.34, 0.25, 0.38, 0.42, 0.50, 0.66, 0.80)

// Google's Material Icons (Apache 2.0), on a 24 x 24 grid.
private const val MIC = "M12,14c1.66,0 2.99,-1.34 2.99,-3L15,5c0,-1.66 -1.34,-3 -3,-3S9,3.34 9,5v6c0,1.66 1.34,3 3,3zM17.3,11c0,3 -2.54,5.1 -5.3,5.1S6.7,14 6.7,11H5c0,3.41 2.72,6.23 6,6.72V21h2v-3.28c3.28,-0.48 6,-3.3 6,-6.72h-1.7z"
private const val CAMERA = "M12,8.8a3.2,3.2 0,1 0,0 6.4a3.2,3.2 0,1 0,0 -6.4zM9,2L7.17,4H4c-1.1,0 -2,0.9 -2,2v12c0,1.1 0.9,2 2,2h16c1.1,0 2,-0.9 2,-2V6c0,-1.1 -0.9,-2 -2,-2h-3.17L15,2H9zM12,17c-2.76,0 -5,-2.24 -5,-5s2.24,-5 5,-5 5,2.24 5,5 -2.24,5 -5,5z"
private const val PLAY = "M8,5v14l11,-7z"
private const val ARROW = "M12,4l-1.41,1.41L16.17,11H4v2h12.17l-5.58,5.59L12,20l8,-8z"
private const val PLUS = "M19,13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"
private const val STOP = "M8,6h8c1.1,0 2,0.9 2,2v8c0,1.1 -0.9,2 -2,2H8c-1.1,0 -2,-0.9 -2,-2V8c0,-1.1 0.9,-2 2,-2z"
private const val DOTS = "M6,10c-1.1,0 -2,0.9 -2,2s0.9,2 2,2 2,-0.9 2,-2 -0.9,-2 -2,-2zM18,10c-1.1,0 -2,0.9 -2,2s0.9,2 2,2 2,-0.9 2,-2 -0.9,-2 -2,-2zM12,10c-1.1,0 -2,0.9 -2,2s0.9,2 2,2 2,-0.9 2,-2 -0.9,-2 -2,-2z"
private const val DONE = "M12,2C6.48,2 2,6.48 2,12s4.48,10 10,10 10,-4.48 10,-10S17.52,2 12,2zM10,17l-5,-5 1.41,-1.41L10,14.17l7.59,-7.59L19,8l-9,9z"
private const val UNDO = "M12.5,8c-2.65,0 -5.05,0.99 -6.9,2.6L2,7v9h9l-3.62,-3.62c1.39,-1.16 3.16,-1.88 5.12,-1.88 3.54,0 6.55,2.31 7.6,5.5l2.37,-0.78C21.08,11.03 17.15,8 12.5,8z"
private const val FOOD = "M11,9H9V2H7v7H5V2H3v7c0,2.12 1.66,3.84 3.75,3.97V22h2.5v-9.03C11.34,12.84 13,11.12 13,9V2h-2v7zM16,6v8h2.5v8H21V2c-2.76,0 -5,2.24 -5,4z"
