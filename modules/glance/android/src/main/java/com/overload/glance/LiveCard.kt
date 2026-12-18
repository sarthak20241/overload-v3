package com.overload.glance

import android.Manifest
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.Locale
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

/**
 * The running workout in a notification: on the lock screen, in the shade, and on
 * Android 16+ as a Live Update (a chip in the status bar). JavaScript makes the content
 * (lib/workoutGlance.ts CardState). A button changes the card at once, saves the press,
 * and the app then logs it and sends the true card: the rules are those of
 * targets/widget/_shared/WorkoutIntents.swift.
 */
internal object LiveCard {
  private const val CHANNEL = "workout_live"
  private const val REST_CHANNEL = "workout_rest"
  private const val ID = 4201
  private const val REST_ID = 4202
  /** The next set's button stands where this one was: a double tap must not log that too. */
  private const val LOG_GAP_MS = 3_000L

  private val main = Handler(Looper.getMainLooper())
  private var loggedAt = -LOG_GAP_MS

  // ── The app's side ─────────────────────────────────────────────────────────

  /** False: Android does not show it (notifications are off). Ask again later. */
  fun sync(context: Context, json: String, afterLog: String?): Boolean = synchronized(Store.lock) {
    val session = Store.parse(json)?.text("sessionId") ?: return false
    Store.put(context, Store.CARD to json, Store.AFTER_LOG to afterLog)
    if (!allowed(context)) return false
    // The person swiped this workout's card away: leave it so.
    if (Store.get(context, Store.CARD_GONE) != session) show(context)
    else schedule(context)
    true
  }

  fun end(context: Context) = synchronized(Store.lock) {
    Store.put(
      context, Store.CARD to null, Store.AFTER_LOG to null, Store.CARD_GONE to null, Store.REST_NOTE to null,
      *Store.pending(context, Store.ACTION).map { (Store.ACTION + it.text("id")) to null as String? }.toTypedArray(),
    )
    NotificationManagerCompat.from(context).apply { cancel(ID); cancel(REST_ID) }
    schedule(context)
  }

  /** "Rest is over": kept here, because only an alarm of our own can ring on time with the app closed. */
  fun setRestNote(context: Context, json: String?) = synchronized(Store.lock) {
    val late = (Store.parse(json)?.number("atMs") ?: 0.0) <= System.currentTimeMillis()
    Store.put(context, Store.REST_NOTE to json.takeUnless { late })
    NotificationManagerCompat.from(context).cancel(REST_ID)
    schedule(context)
  }

  /** After a restart of the phone or an update of the app: both take notifications and alarms away. */
  fun restore(context: Context) = synchronized(Store.lock) {
    val card = Store.json(context, Store.CARD) ?: return
    if (allowed(context) && Store.get(context, Store.CARD_GONE) != card.text("sessionId")) show(context) else schedule(context)
  }

  // ── The buttons ────────────────────────────────────────────────────────────

  /** True: saved for the app. */
  fun press(context: Context, kind: String, sessionId: String, setKey: String, by: Int): Boolean = synchronized(Store.lock) {
    val card = Store.json(context, Store.CARD) ?: return false
    if (card.text("sessionId") != sessionId) return false
    val tapped = SystemClock.elapsedRealtime()
    if (kind == "log" && tapped - loggedAt < LOG_GAP_MS) return false
    val state = card.getJSONObject("state")
    if (kind != "restAdd" && state.text("setKey") != setKey) return false // A late tap: the card has moved on.
    val now = Store.now()
    var note = Store.json(context, Store.REST_NOTE)
    val value: Int
    when (kind) {
      "log" -> {
        value = state.optInt("reps")
        loggedAt = tapped
        note = null
        Store.json(context, Store.AFTER_LOG)?.takeIf { it.text("forKey") == setKey }?.let { after ->
          val next = after.getJSONObject("state")
          val rest = after.optDouble("restSeconds", 0.0)
          if (rest > 0) next.put("restStart", now).put("restEnd", now + rest)
          card.put("state", next)
        }
      }
      "reps" -> {
        value = min(999, max(1, state.optInt("reps") + by))
        state.put("reps", value)
      }
      "restAdd" -> {
        if (phase(state) != "rest") return false
        value = by
        val end = max(state.number("restEnd") ?: 0.0, now) + by
        state.put("restEnd", end)
        note?.put("atMs", end * 1000)
      }
      "next" -> { value = 0; note = null }
      else -> return false
    }
    val id = UUID.randomUUID().toString()
    val action = JSONObject().put("id", id).put("kind", kind).put("sessionId", sessionId).put("setKey", setKey).put("value", value).put("at", now)
    Store.put(context, Store.ACTION + id to action.toString(), Store.CARD to card.toString(), Store.REST_NOTE to note?.toString())
    if (kind == "log" || kind == "next") NotificationManagerCompat.from(context).cancel(REST_ID)
    show(context)
    true
  }

  fun swipedAway(context: Context, sessionId: String) = Store.put(context, Store.CARD_GONE to sessionId)

  // ── The end of a rest ──────────────────────────────────────────────────────

  /** The alarm rang, maybe on the way there. At the end: the next set's card, and the note. */
  fun tick(context: Context) = synchronized(Store.lock) {
    val end = restEndsAt(context) ?: return
    if (System.currentTimeMillis() < end - 200) return schedule(context)
    val card = Store.json(context, Store.CARD)
    val note = Store.json(context, Store.REST_NOTE)
    Store.put(context, Store.REST_NOTE to null)
    if (card != null && allowed(context) && Store.get(context, Store.CARD_GONE) != card.text("sessionId")) show(context)
    if (note != null && allowed(context) && !onScreen()) ring(context, note, card)
  }

  private fun restEndsAt(context: Context): Long? {
    Store.json(context, Store.REST_NOTE)?.number("atMs")?.let { return it.toLong() }
    val state = Store.json(context, Store.CARD)?.optJSONObject("state") ?: return null
    return if (phase(state) == "rest") (state.number("restEnd")!! * 1000).toLong() else null
  }

  /**
   * Rings at the end of the rest with the screen off, and needs no "exact alarm" permission.
   * Android may ring such an alarm late, by up to 3/4 of the time it was set ahead, and
   * rings one set less than 10 s ahead on time. So each alarm is set to ring, at its
   * latest, at the end of the rest, and the one before the end is on time.
   */
  private fun schedule(context: Context) {
    val alarms = context.getSystemService(AlarmManager::class.java)
    val tick = PendingIntent.getBroadcast(
      context, 0, Intent(context, PressReceiver::class.java).setAction(PressReceiver.TICK),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    main.removeCallbacksAndMessages(this)
    val left = (restEndsAt(context) ?: return alarms.cancel(tick)) - System.currentTimeMillis()
    val wait = if (left < 10_000) max(0, left) else (left / 1.75).toLong()
    alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + wait, tick)
    // While the app still runs, to the moment.
    val app = context.applicationContext
    main.postAtTime({ tick(app) }, this, SystemClock.uptimeMillis() + max(0, left))
  }

  private fun ring(context: Context, note: JSONObject, card: JSONObject?) {
    channels(context)
    val open = card?.text("url")?.takeIf { it.isNotEmpty() } ?: "overload:///"
    notify(context, REST_ID, NotificationCompat.Builder(context, REST_CHANNEL)
      .setSmallIcon(R.drawable.glance_workout)
      .setColor(Palette.named(card?.optJSONObject("state")?.text("theme")).lit)
      .setContentTitle(note.text("title")).setContentText(note.text("body"))
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(Links.open(context, open))
      .setAutoCancel(true)
      .setTimeoutAfter(90_000)
      .build())
  }

  private fun onScreen(): Boolean {
    val me = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(me)
    return me.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }

  // ── The notification ───────────────────────────────────────────────────────

  /** A rest that is over is the next step, also before the app says so. */
  private fun phase(state: JSONObject): String =
    if (state.text("phase") == "rest" && (state.number("restEnd") ?: 0.0) <= Store.now()) state.text("afterRest") else state.text("phase")

  private fun allowed(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
    val manager = NotificationManagerCompat.from(context)
    return manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
  }

  private fun channels(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    // Not "low": Android can keep silent notifications off the lock screen.
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Live workout", NotificationManager.IMPORTANCE_DEFAULT).apply {
      description = "Your set, your rest and the buttons to log, while you train"
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    })
    manager.createNotificationChannel(NotificationChannel(REST_CHANNEL, "Rest is over", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Tells you when your rest ends"
      enableVibration(true)
      setShowBadge(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    })
  }

  private fun notify(context: Context, id: Int, notification: Notification) {
    try {
      NotificationManagerCompat.from(context).notify(id, notification)
    } catch (_: SecurityException) { /* Turned off a moment ago. */ }
  }

  private fun show(context: Context) {
    val card = Store.json(context, Store.CARD) ?: return
    channels(context)
    notify(context, ID, build(context, card))
    schedule(context)
  }

  private fun build(context: Context, card: JSONObject): Notification {
    val s = card.getJSONObject("state")
    val session = card.text("sessionId")
    val key = s.text("setKey")
    val now = phase(s)
    val step = if (now == "rest") s.text("afterRest") else now
    val open = Links.open(context, card.text("url"))
    val color = Palette.named(s.text("theme")).lit
    val set = listOf(s.text("setLabel"), load(s)).filter { it.isNotEmpty() }.joinToString(" · ")

    val b = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.glance_workout)
      .setColor(color)
      .setSubText(card.text("workoutName"))
      .setCategory(NotificationCompat.CATEGORY_WORKOUT)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true).setOnlyAlertOnce(true).setLocalOnly(true)
      .setRequestPromotedOngoing(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(open)
      .setDeleteIntent(PressReceiver.intent(context, PressReceiver.GONE, session))

    when (now) {
      "rest" -> b.setContentTitle(if (step == "done") "Rest" else "Rest, then ${s.text("exercise")}").setContentText(if (step == "done") s.text("exercise") else set)
      "done" -> b.setContentTitle(s.text("exercise")).setContentText("Nice work. Tap to finish.")
      "paused" -> b.setContentTitle(s.text("exercise")).setContentText("Paused at ${clock(s.number("pausedElapsed") ?: 0.0)}")
      else -> b.setContentTitle(s.text("exercise")).setContentText(set)
    }

    // The clock runs by itself: the rest down to zero, else the workout up.
    when (now) {
      "paused" -> b.setShowWhen(false)
      "rest" -> b.setWhen((s.number("restEnd")!! * 1000).toLong()).setUsesChronometer(true).setChronometerCountDown(true).setShowWhen(true)
      else -> b.setWhen((s.optDouble("startedAt") * 1000).toLong()).setUsesChronometer(true).setShowWhen(true)
    }
    // The chip in the status bar. In a rest it shows the clock.
    when (now) {
      "rest" -> {}
      "done" -> b.setShortCriticalText("Done")
      "next" -> b.setShortCriticalText("Next")
      "paused" -> b.setShortCriticalText("Paused")
      else -> b.setShortCriticalText(shortLoad(s).ifEmpty { "Lift" })
    }

    val planned = s.optInt("setsPlanned")
    val done = min(s.optInt("setsDone"), planned)
    if (planned in 1..12 && now != "done") {
      if (Build.VERSION.SDK_INT >= 36) {
        b.setStyle(NotificationCompat.ProgressStyle()
          .setProgressSegments(List(planned) { NotificationCompat.ProgressStyle.Segment(100).setColor(color) })
          .setProgress(done * 100))
      } else {
        b.setProgress(planned, done, false)
      }
    }

    fun button(label: String, kind: String, by: Int = 0) =
      b.addAction(NotificationCompat.Action.Builder(0, label, PressReceiver.intent(context, kind, session, if (kind == "restAdd") "" else key, by)).build())
    val canLog = step == "lift" && s.optBoolean("canLog")
    // Three buttons share the row: on a small phone with big text "Log set" would be cut.
    val tight = context.resources.configuration.run { screenWidthDp / fontScale < 330 }
    when {
      now == "rest" && canLog -> { button("Log set", "log"); button("+15 s", "restAdd", 15) }
      now == "rest" && step == "next" -> { button("Start next", "next"); button("+15 s", "restAdd", 15) }
      now == "rest" -> button("+15 s", "restAdd", 15)
      canLog -> { button(if (tight) "Log" else "Log set", "log"); button("−1 rep", "reps", -1); button("+1 rep", "reps", 1) }
      step == "next" -> button("Start", "next")
    }
    return b.build()
  }

  /** "80 kg × 8", "12 reps" or "5 km" */
  private fun load(s: JSONObject): String {
    val (weight, reps) = s.text("weight") to s.optInt("reps")
    if (reps > 0) return if (weight.isEmpty()) "$reps reps" else "$weight × $reps"
    return listOf(weight, s.text("measure")).filter { it.isNotEmpty() }.joinToString(" · ")
  }

  /** "80×8" or "8 reps": the chip shows up to 7 letters whole. */
  private fun shortLoad(s: JSONObject): String {
    val number = s.text("weight").removeSuffix(" kg").removeSuffix(" lbs")
    if (s.optInt("reps") > 0) return if (number.isEmpty()) "${s.optInt("reps")} reps" else "$number×${s.optInt("reps")}"
    return s.text("measure").ifEmpty { s.text("weight") }
  }

  /** 1:02:09 or 12:09 */
  fun clock(seconds: Double): String {
    val t = max(0, seconds.toInt())
    return if (t >= 3600) String.format(Locale.US, "%d:%02d:%02d", t / 3600, t % 3600 / 60, t % 60) else String.format(Locale.US, "%d:%02d", t / 60, t % 60)
  }
}

/** The screens a tap opens: the same addresses as Links in targets/widget/Parts.swift. */
internal object Links {
  const val FOOD = "overload:///nutrition?focus=ai"
  const val FUEL = "overload:///nutrition"
  const val MIC = "overload:///nutrition?focus=mic"
  const val CAMERA = "overload:///nutrition?focus=camera"
  const val SAID = "overload:///nutrition?focus=said"
  const val TODAY = "overload:///(app)?today=open"
  const val START = "overload:///(app)?today=start"

  fun open(context: Context, url: String): PendingIntent = PendingIntent.getActivity(
    context, 0, Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )
}
