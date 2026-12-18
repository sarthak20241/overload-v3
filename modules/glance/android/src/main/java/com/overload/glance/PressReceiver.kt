package com.overload.glance

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper

/**
 * The buttons of the live card and the Undo of the food widgets, and the moments when
 * Android wants them drawn again. A press changes what is on screen at once and is
 * saved; then the app's code gets time to do it, also when the app was closed.
 */
class PressReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val session = intent.getStringExtra("session") ?: ""
    when (val action = intent.action) {
      TICK -> LiveCard.tick(context)
      GONE -> LiveCard.swipedAway(context, session)
      REDRAW -> redraw(context)
      UNDO -> if (FoodBox.undo(context, intent.getStringExtra("undo") ?: "")) wakeApp(context) { GlanceModule.food() }
      Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> {
        LiveCard.restore(context)
        redraw(context)
      }
      "log", "reps", "restAdd", "next" ->
        if (LiveCard.press(context, action, session, intent.getStringExtra("setKey") ?: "", intent.getIntExtra("by", 0))) {
          wakeApp(context) { GlanceModule.action() }
        }
    }
  }

  private fun redraw(context: Context) {
    val wait = goAsync()
    Widgets.redraw(context) { wait.finish() }
  }

  /**
   * Holds the process while the app does the press. Android gives a tap 10 seconds, and
   * a slow phone needs longer to start the app: PressJob goes on from there.
   */
  private fun wakeApp(context: Context, tell: () -> Unit) {
    val wait = goAsync()
    var over = false
    val finish = Runnable { if (!over) { over = true; wait.finish() } }
    val main = Handler(Looper.getMainLooper())
    main.postDelayed(finish, HOLD_MS)
    PressJob.keep(context)
    tell()
    JsRunner.run(context) {
      PressJob.done(context)
      main.post(finish)
    }
  }

  companion object {
    const val TICK = "tick"
    const val GONE = "gone"
    const val REDRAW = "redraw"
    const val UNDO = "undo"
    private const val HOLD_MS = 5_000L

    internal fun intent(context: Context, kind: String, session: String, setKey: String = "", by: Int = 0): PendingIntent =
      send(context, Uri.fromParts("press", "$kind/$session/$setKey/$by", null), Intent().setAction(kind)
        .putExtra("session", session).putExtra("setKey", setKey).putExtra("by", by))

    internal fun undo(context: Context, undo: String): PendingIntent =
      send(context, Uri.fromParts("press", "undo/${undo.hashCode()}", null), Intent().setAction(UNDO).putExtra("undo", undo))

    internal fun redrawIntent(context: Context): PendingIntent =
      send(context, Uri.fromParts("press", "redraw", null), Intent().setAction(REDRAW))

    /** `name` keeps two buttons apart: Android takes intents that differ only in their extras for the same one. */
    private fun send(context: Context, name: Uri, intent: Intent): PendingIntent = PendingIntent.getBroadcast(
      context, 0, intent.setClass(context, PressReceiver::class.java).setData(name),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }
}
