package com.overload.glance

import android.app.AlarmManager
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.Executors
import kotlin.math.roundToInt

/** One entry of the launcher's list each; `kind` and `family` are the names the app knows (lib/widgetGuide.ts). */
sealed class GlanceWidget(internal val shape: Shape, internal val kind: String, internal val family: String) : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = redraw(context)
  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = redraw(context)

  private fun redraw(context: Context) {
    val wait = goAsync()
    Widgets.redraw(context) { wait?.finish() }
  }
}

internal class FuelWide : GlanceWidget(Shape.FUEL_WIDE, "fuel", "systemMedium")
internal class FuelSmall : GlanceWidget(Shape.FUEL_SMALL, "fuel", "systemSmall")
internal class TrainingWide : GlanceWidget(Shape.TRAINING_WIDE, "training", "systemMedium")
internal class TrainingSmall : GlanceWidget(Shape.TRAINING_SMALL, "training", "systemSmall")
internal class TodayLarge : GlanceWidget(Shape.TODAY, "today", "systemLarge")

internal object Widgets {
  private val all: List<GlanceWidget> = listOf(FuelWide(), FuelSmall(), TrainingWide(), TrainingSmall(), TodayLarge())
  /** Pictures are drawn off the app's own threads, one set at a time. */
  private val line = Executors.newSingleThreadExecutor()

  private fun ids(context: Context, w: GlanceWidget): IntArray =
    AppWidgetManager.getInstance(context)?.getAppWidgetIds(ComponentName(context, w.javaClass)) ?: IntArray(0)

  /** "fuel systemMedium"; a second one of the same gets a number, so a new widget is always a new name (widgetCame). */
  fun onHomeScreen(context: Context): List<String> =
    all.flatMap { w -> List(ids(context, w).size) { i -> "${w.kind} ${w.family}" + if (i > 0) " ${i + 1}" else "" } }

  fun redraw(context: Context, done: () -> Unit = {}) {
    val app = context.applicationContext
    line.execute {
      try {
        val mine = all.map { it to ids(app, it) }.filter { it.second.isNotEmpty() }
        if (mine.isNotEmpty()) {
          val entry = Entry.load(app)
          for ((widget, list) in mine) for (id in list) {
            try {
              AppWidgetManager.getInstance(app).updateAppWidget(id, views(app, widget, id, entry))
            } catch (e: Exception) {
              Log.w("Glance", "a widget was not drawn", e)
            }
          }
          wakeNext(app)
        }
      } finally {
        done()
      }
    }
  }

  /**
   * The app draws the widgets on every change. By themselves they change with a new day,
   * and when a message has been up long enough. The phone is not woken for it.
   */
  private fun wakeNext(context: Context) {
    val now = System.currentTimeMillis()
    val midnight = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli() + 1_000
    val note = Store.json(context, Store.WIDGETS)?.optJSONObject("note")?.number("until")?.let { (it * 1000).toLong() + 500 }
    val voice = Store.json(context, Store.VOICE)?.number("at")?.let { ((it + Store.VOICE_SECONDS) * 1000).toLong() + 500 }
    val next = listOfNotNull(midnight, note, voice).filter { it > now }.min()
    context.getSystemService(AlarmManager::class.java).set(AlarmManager.RTC, next, PressReceiver.redrawIntent(context))
  }

  private fun views(context: Context, widget: GlanceWidget, id: Int, entry: Entry): RemoteViews {
    val options = AppWidgetManager.getInstance(context).getAppWidgetOptions(id)
    if (Build.VERSION.SDK_INT >= 31) {
      @Suppress("DEPRECATION")
      val sizes = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)?.distinct()?.filter { it.width > 0 && it.height > 0 }?.take(4)
      if (!sizes.isNullOrEmpty()) return RemoteViews(sizes.associateWith { one(context, widget, entry, it.width, it.height) })
    }
    // Upright, a widget is at its narrowest and its tallest.
    val upright = context.resources.configuration.orientation != Configuration.ORIENTATION_LANDSCAPE
    val width = options.getInt(if (upright) AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH else AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH)
    val height = options.getInt(if (upright) AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT else AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)
    val (w, h) = usual(widget.shape)
    return one(context, widget, entry, if (width > 0) width.toFloat() else w, if (height > 0) height.toFloat() else h)
  }

  private fun usual(shape: Shape) = when (shape) {
    Shape.FUEL_SMALL, Shape.TRAINING_SMALL -> 165f to 165f
    Shape.FUEL_WIDE, Shape.TRAINING_WIDE -> 340f to 165f
    Shape.TODAY -> 340f to 350f
  }

  /** A widget made wider or narrower by hand takes the layout that fits. */
  private fun fitting(shape: Shape, width: Float, height: Float): Shape {
    val wide = width >= 250 && width >= height * 1.25
    return when (shape) {
      Shape.FUEL_SMALL, Shape.FUEL_WIDE -> if (wide) Shape.FUEL_WIDE else Shape.FUEL_SMALL
      Shape.TRAINING_SMALL, Shape.TRAINING_WIDE -> if (wide) Shape.TRAINING_WIDE else Shape.TRAINING_SMALL
      Shape.TODAY -> shape
    }
  }

  private fun one(context: Context, widget: GlanceWidget, entry: Entry, width: Float, height: Float): RemoteViews {
    val art = WidgetArt.draw(context, fitting(widget.shape, width, height), entry, width, height)
    val (w, h) = art.picture.width to art.picture.height
    val pkg = context.packageName
    return RemoteViews(pkg, R.layout.glance_widget).apply {
      setImageViewBitmap(R.id.glance_art, art.picture)
      setContentDescription(R.id.glance_art, art.says)
      setOnClickPendingIntent(R.id.glance_art, Links.open(context, art.tap))
      removeAllViews(R.id.glance_zones)
      art.clock?.let { clock ->
        addView(R.id.glance_zones, RemoteViews(pkg, R.layout.glance_clock).apply {
          setViewPadding(R.id.glance_place, clock.x.roundToInt(), clock.y.roundToInt(), 0, 0)
          setTextViewTextSize(R.id.glance_time, TypedValue.COMPLEX_UNIT_PX, clock.size)
          setTextColor(R.id.glance_time, clock.color)
          setChronometer(R.id.glance_time, SystemClock.elapsedRealtime() - (System.currentTimeMillis() - (clock.startedAt * 1000).toLong()), null, true)
        })
      }
      for (zone in art.zones) {
        addView(R.id.glance_zones, RemoteViews(pkg, if (zone.round) R.layout.glance_zone else R.layout.glance_zone_plain).apply {
          setViewPadding(R.id.glance_place, zone.box.left.roundToInt(), zone.box.top.roundToInt(), w - zone.box.right.roundToInt(), h - zone.box.bottom.roundToInt())
          setContentDescription(R.id.glance_tap, zone.says)
          setOnClickPendingIntent(R.id.glance_tap, when (zone.tap) {
            is Tap.Open -> Links.open(context, zone.tap.url)
            is Tap.Undo -> PressReceiver.undo(context, zone.tap.undo)
            is Tap.Talk -> FoodVoiceService.tap(context)
          })
        })
      }
      setViewVisibility(R.id.glance_zones, if (art.zones.isEmpty() && art.clock == null) View.GONE else View.VISIBLE)
    }
  }

  // ── The guide ──────────────────────────────────────────────────────────────

  fun canPin(context: Context) = AppWidgetManager.getInstance(context)?.isRequestPinAppWidgetSupported == true

  /** The launcher shows its own window, with the person's own numbers in the picture. */
  fun pin(context: Context, kind: String): Boolean {
    val widget = all.firstOrNull { it.kind == kind } ?: return false
    val (w, h) = usual(widget.shape)
    val picture = rounded(WidgetArt.draw(context, widget.shape, Entry.load(context), w, h).picture, 24 * context.resources.displayMetrics.density)
    val view = RemoteViews(context.packageName, R.layout.glance_preview).apply { setImageViewBitmap(R.id.glance_art, picture) }
    val preview = Bundle().apply { putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW, view) }
    return AppWidgetManager.getInstance(context).requestPinAppWidget(ComponentName(context, widget.javaClass), preview, null)
  }

  private fun rounded(picture: Bitmap, radius: Float): Bitmap {
    val out = Bitmap.createBitmap(picture.width, picture.height, Bitmap.Config.ARGB_8888)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = BitmapShader(picture, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) }
    Canvas(out).drawRoundRect(0f, 0f, out.width.toFloat(), out.height.toFloat(), radius, radius, paint)
    return out
  }
}
