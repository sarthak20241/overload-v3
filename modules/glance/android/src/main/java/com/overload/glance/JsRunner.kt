package com.overload.glance

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import java.util.UUID

/**
 * Wakes the app's JavaScript for a press on a widget or on the card, also when the app is
 * closed, and keeps its timers going while the app is not on screen. The task is
 * lib/glanceTask.ts (registered in index.js): it does what waits in Store.
 */
internal object JsRunner {
  const val TASK = "OverloadGlance"
  private const val LIMIT_MS = 55_000L
  private val main = Handler(Looper.getMainLooper())
  /** The runs that are on, by the name the task got. */
  private val ends = HashMap<String, () -> Unit>()

  /** `done` runs once: when the task is over, or could not start. */
  fun run(context: Context, done: () -> Unit = {}) {
    var over = false
    val finish = { if (!over) { over = true; done() } }
    main.post {
      var stopWaiting = {}
      try {
        val host = (context.applicationContext as ReactApplication).reactHost ?: return@post finish()
        val ready = host.currentReactContext
        if (ready != null) return@post start(ready, finish)
        val listener = object : ReactInstanceEventListener {
          override fun onReactContextInitialized(context: ReactContext) {
            host.removeReactInstanceEventListener(this)
            main.post { start(context, finish) }
          }
        }
        host.addReactInstanceEventListener(listener)
        stopWaiting = { host.removeReactInstanceEventListener(listener) }
        host.start()
      } catch (e: Exception) {
        // The press is saved: the app does it when it opens.
        Log.w("Glance", "the app's code did not start", e)
        stopWaiting()
        finish()
      }
    }
  }

  private fun start(react: ReactContext, finish: () -> Unit) {
    val run = UUID.randomUUID().toString()
    try {
      val tasks = HeadlessJsTaskContext.getInstance(react)
      val id = tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap().apply { putString("run", run) }, LIMIT_MS, true))
      ends[run] = {
        tasks.finishTask(id)
        finish()
      }
      main.postDelayed({ end(run) }, LIMIT_MS)
    } catch (e: Exception) {
      Log.w("Glance", "the task did not start", e)
      finish()
    }
  }

  /** The app's code says so (lib/glanceTask.ts), or its time is up. */
  fun end(run: String) = main.post { ends.remove(run)?.invoke() }
}
