package com.oneloneraven.engage

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.os.SystemClock

private const val CHECK_EVERY_MS = 5 * 60_000L
private const val CHECK_TAKES_MS = 30_000L
private const val CHECK = "com.oneloneraven.engage.CHECK"
private val WAKES = setOf(CHECK, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)

/**
 * Starts the connection when the phone does, and wakes it to check it. Android stretches the time between checks to
 * about nine minutes while the phone sleeps.
 */
class Wake : BroadcastReceiver() {
    override fun onReceive(
        context: Context,
        intent: Intent,
    ) {
        if (intent.action !in WAKES || Device(context).id == null) return
        hold(context, CHECK_TAKES_MS)
        again(context)
        ConnectionService.start(context)
    }

    companion object {
        /** Asks for the next check. */
        fun again(context: Context) =
            context.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + CHECK_EVERY_MS,
                alarm(context),
            )

        fun stop(context: Context) = context.getSystemService(AlarmManager::class.java).cancel(alarm(context))

        /** Keeps the phone awake for long enough to deal with something, and no longer. */
        fun hold(
            context: Context,
            forMs: Long,
        ) = context
            .getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "engage:connection")
            .acquire(forMs)

        private fun alarm(context: Context) =
            PendingIntent.getBroadcast(
                context,
                0,
                Intent(CHECK).setClass(context, Wake::class.java),
                PendingIntent.FLAG_IMMUTABLE,
            )
    }
}
