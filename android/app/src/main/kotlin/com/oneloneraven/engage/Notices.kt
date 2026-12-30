package com.oneloneraven.engage

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import java.time.Instant
import java.time.format.DateTimeParseException

const val CONNECTION_NOTICE = 1
private const val REMOVED_NOTICE = 2
private const val NEWS = "news"
private const val CONNECTION = "connection"

/** What the app shows in Android's notifications. Its own go by number, and Engage's by the id Engage gave them. */
class Notices(
    private val context: Context,
) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    init {
        val connection =
            NotificationChannel(
                CONNECTION,
                context.getString(R.string.channel_connection),
                NotificationManager.IMPORTANCE_LOW,
            )
        connection.description = context.getString(R.string.channel_connection_detail)
        connection.setShowBadge(false)
        val news =
            NotificationChannel(NEWS, context.getString(R.string.channel_news), NotificationManager.IMPORTANCE_HIGH)
        manager.createNotificationChannels(listOf(news, connection))
    }

    /** The one Android asks for while the app keeps its connection open. */
    fun connection(isConnected: Boolean): Notification =
        Notification
            .Builder(context, CONNECTION)
            .setSmallIcon(R.drawable.ic_notice)
            .setContentTitle(context.getString(if (isConnected) R.string.connected else R.string.not_connected))
            .setContentIntent(opens("/notifications"))
            .setShowWhen(false)
            .setOngoing(true)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .build()

    fun showConnection(isConnected: Boolean) = manager.notify(CONNECTION_NOTICE, connection(isConnected))

    fun show(news: News) {
        val isSummary = news.missed > 0
        val title = if (isSummary) context.getString(R.string.missed, news.missed) else news.title
        val body = if (isSummary) context.getString(R.string.missed_detail) else news.body
        val notice =
            notice(title, body, news.path).setWhen(timeOf(news.at)).setShowWhen(true).setOnlyAlertOnce(news.id != 0L)
        manager.notify(NEWS, news.id.toInt(), notice.build())
    }

    fun showRemoved() {
        val title = context.getString(R.string.removed)
        manager.notify(
            REMOVED_NOTICE,
            notice(title, context.getString(R.string.removed_detail), "/notifications").build(),
        )
    }

    private fun notice(
        title: String,
        body: String,
        path: String,
    ) = Notification
        .Builder(context, NEWS)
        .setSmallIcon(R.drawable.ic_notice)
        .setContentTitle(title)
        .setContentText(body)
        .setContentIntent(opens(path))
        .setAutoCancel(true)

    private fun opens(path: String): PendingIntent {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("com.oneloneraven.engage:$path"))
        intent.setClass(context, MainActivity::class.java)
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    }

    private fun timeOf(at: String?): Long =
        try {
            Instant.parse(at.orEmpty()).toEpochMilli()
        } catch (_: DateTimeParseException) {
            System.currentTimeMillis()
        }
}
