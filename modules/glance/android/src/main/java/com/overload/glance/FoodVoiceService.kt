package com.overload.glance

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.json.JSONObject
import java.io.File
import java.util.UUID
import kotlin.math.log10
import kotlin.math.max

/**
 * Listens from the widget's mic with the app closed: one tap starts, and it stops by
 * itself when the person stops talking (or on a second tap). Android lets a tap on a
 * widget start a "microphone" service from the background, and asks for this
 * notification while it runs. The rules are those of FoodVoice in
 * targets/widget/_shared/FoodIntents.swift.
 */
class FoodVoiceService : Service() {
  private val main = Handler(Looper.getMainLooper())
  private var recorder: MediaRecorder? = null
  private var clip: File? = null
  private var focus: AudioFocusRequest? = null
  private var awake: PowerManager.WakeLock? = null
  private var voiced = 0.0
  /** One more for each recording, so an old timer never ends a new one. */
  private var turn = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    current = this
    val listening = recorder != null
    val thinking = !listening && awake != null
    // Android wants the notification first, also for the tap that stops.
    val up = front(if (thinking) "One moment" else "Listening", if (thinking) WRITING else "Say what you ate", !thinking)
    when {
      listening -> stop()
      thinking -> {} // The last clip is still with the app.
      up -> start()
      else -> failed("The mic is off", "Tap to turn it on")
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    turn += 1
    drop()
    awake?.release()
    awake = null
    if (current === this) current = null
    super.onDestroy()
  }

  private fun start() {
    turn += 1
    voiced = 0.0
    dropOldClips()
    awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "overload:food-voice").apply { acquire(130_000) }
    try {
      val audio = getSystemService(AudioManager::class.java)
      focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .build().also { audio.requestAudioFocus(it) }
      val file = File(File(cacheDir, "tmp").apply { mkdirs() }, "food-${UUID.randomUUID()}.m4a")
      clip = file
      @Suppress("DEPRECATION")
      val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(this) else MediaRecorder()
      recorder = r
      // The same clip as the app's own mic (lib/voiceInput.ts VOICE_RECORDING).
      r.setAudioSource(MediaRecorder.AudioSource.MIC)
      r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
      r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
      r.setAudioSamplingRate(16_000)
      r.setAudioChannels(1)
      r.setAudioEncodingBitRate(32_000)
      r.setOutputFile(file.path)
      r.setOnErrorListener { _, _, _ -> stop() }
      r.prepare()
      r.start()
    } catch (e: Exception) {
      Log.w("Glance", "the mic did not start", e)
      return failed("The mic did not start", "Tap to open Overload")
    }
    FoodBox.voicePhase(this, "listening")
    listen(turn)
  }

  private fun listen(mine: Int) {
    var quiet = 0.0
    var total = 0.0
    var peak = -160.0
    main.postDelayed(object : Runnable {
      override fun run() {
        val r = recorder
        if (mine != turn || r == null) return
        val amplitude = try { r.maxAmplitude } catch (_: Exception) { return stop() }
        val level = if (amplitude > 0) 20 * log10(amplitude / 32_767.0) else -160.0
        peak = max(peak, level)
        val on = level >= max(LOUD, peak - ROOM)
        total += STEP
        if (on) voiced += STEP
        quiet = if (on) 0.0 else quiet + STEP
        val spoke = voiced >= MIN_VOICED
        if ((spoke && quiet >= END_QUIET) || (!spoke && total >= NO_SPEECH) || total >= LONGEST) return stop()
        main.postDelayed(this, (STEP * 1000).toLong())
      }
    }, (STEP * 1000).toLong())
  }

  private fun stop() {
    val r = recorder ?: return
    recorder = null
    val file = clip
    // stop() throws when nothing was recorded.
    val ok = try { r.stop(); true } catch (_: Exception) { false }
    r.release()
    letSoundGo()
    if (!ok || file == null || voiced < MIN_VOICED) return failed("I heard nothing", "Tap the mic to try again")
    clip = null // The app deletes it.
    FoodBox.voicePhase(this, "thinking")
    front("One moment", WRITING, false)
    val mine = turn
    main.postDelayed({ if (mine == turn) failed("This takes long", "Tap to check your food log") }, (THINKING * 1000).toLong())
    FoodBox.save(this, "voice", JSONObject().put("path", file.path).put("voicedMs", (voiced * 1000).toInt()).toString())
    GlanceModule.food()
    JsRunner.run(this)
  }

  /** The app's answer. It has already written the widget's own message. */
  private fun finish(kind: String, text: String, sub: String) {
    if (recorder != null || awake == null) return
    turn += 1
    val mine = turn
    front(text, sub, false, if (kind == "ask") Links.SAID else Links.FUEL)
    awake?.release()
    awake = null
    main.postDelayed({ if (mine == turn) end() }, 4_000)
  }

  private fun failed(text: String, sub: String) {
    FoodBox.say(this, text, sub)
    end()
  }

  private fun end() {
    turn += 1
    drop()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun drop() {
    recorder?.release()
    recorder = null
    clip?.delete()
    clip = null
    letSoundGo()
  }

  private fun letSoundGo() {
    focus?.let { getSystemService(AudioManager::class.java).abandonAudioFocusRequest(it) }
    focus = null
  }

  /** The app deletes each clip it gets. One is left only when Android ended the app while it listened. */
  private fun dropOldClips() {
    File(cacheDir, "tmp").listFiles { f -> f.name.startsWith("food-") && f.name.endsWith(".m4a") && f.lastModified() < System.currentTimeMillis() - 600_000 }
      ?.forEach { it.delete() }
  }

  /** False: Android does not let the mic run (it was turned off a moment ago). */
  private fun front(title: String, text: String, listening: Boolean, url: String = Links.FUEL): Boolean {
    val mic = GlanceModule.micAllowed(this)
    val n = note(title, text, listening, url)
    if (mic) {
      try {
        ServiceCompat.startForeground(this, ID, n, if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
        return true
      } catch (e: Exception) {
        Log.w("Glance", "no mic from here", e)
      }
    }
    // A service that was asked to show itself must do so, or Android ends the app.
    try {
      ServiceCompat.startForeground(this, ID, n, if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE else 0)
    } catch (e: Exception) {
      Log.w("Glance", "no service from here", e)
    }
    return false
  }

  private fun note(title: String, text: String, listening: Boolean, url: String): Notification {
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, "Mic on the widget", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "While you say what you ate, and while Drona AI writes it down"
        setSound(null, null)
        enableVibration(false)
        setShowBadge(false)
      },
    )
    val theme = Store.json(this, Store.WIDGETS)?.text("theme")
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.glance_mic)
      .setColor(if (listening) Palette.STOP else Palette.named(theme).lit)
      .setContentTitle(title).setContentText(text)
      .setOngoing(true).setOnlyAlertOnce(true).setLocalOnly(true).setShowWhen(false)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(Links.open(this, url))
      .apply { if (listening) addAction(0, "Done", tap(this@FoodVoiceService)) }
      .build()
  }

  companion object {
    private const val CHANNEL = "food_voice"
    private const val ID = 4203
    private const val WRITING = "Drona AI writes it down"

    // In step with FoodVoice (Swift). LOUD is higher: Android gives the top of each
    // 0.1 s, iOS the middle, and speech has about 6 dB between the two.
    private const val LOUD = -34.0
    private const val ROOM = 22.0
    private const val STEP = 0.1
    private const val MIN_VOICED = 0.3
    private const val END_QUIET = 2.0
    private const val NO_SPEECH = 8.0
    private const val LONGEST = 60.0
    private const val THINKING = 50.0

    private var current: FoodVoiceService? = null

    internal fun answer(kind: String, text: String, sub: String) {
      val service = current ?: return
      service.main.post { service.finish(kind, text, sub) }
    }

    /** Starts it, or stops it when it listens. Straight from the tap: only then may the mic start with the app closed. */
    internal fun tap(context: Context): PendingIntent = PendingIntent.getForegroundService(
      context, 0, Intent(context, FoodVoiceService::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }
}
