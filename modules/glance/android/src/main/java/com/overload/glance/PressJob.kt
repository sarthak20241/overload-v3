package com.overload.glance

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build

/** Keeps the app's process alive for a press, or starts it again, until no press waits. */
class PressJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    JsRunner.run(this) { jobFinished(params, false) }
    return true
  }

  /** True: Android stopped it, so it comes back later when something still waits. */
  override fun onStopJob(params: JobParameters) =
    Store.pending(this, Store.ACTION).isNotEmpty() || Store.pending(this, Store.FOOD).isNotEmpty()

  companion object {
    private const val ID = 4204

    fun keep(context: Context) {
      val jobs = context.getSystemService(JobScheduler::class.java)
      if (jobs.getPendingJob(ID) != null) return
      val job = JobInfo.Builder(ID, ComponentName(context, PressJob::class.java))
      if (Build.VERSION.SDK_INT >= 31) job.setExpedited(true) else job.setMinimumLatency(3_000).setOverrideDeadline(6_000)
      try { jobs.schedule(job.build()) } catch (_: Exception) { /* The press is saved: the app does it when it opens. */ }
    }

    fun done(context: Context) = context.getSystemService(JobScheduler::class.java).cancel(ID)
  }
}
