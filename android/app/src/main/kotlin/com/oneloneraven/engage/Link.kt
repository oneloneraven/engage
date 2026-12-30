package com.oneloneraven.engage

import android.os.Handler
import android.util.Log
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONException
import org.json.JSONObject

private const val ANSWER_WITHIN_MS = 20_000L
private const val REMOVED = 4001
private const val UNAUTHORISED = 401
private const val SPREAD = 0.2
private const val FIRST_WAIT_MS = 1_000L
private const val LONGEST_AFTER = 4

/** Something to show: one notification, or how many were missed when there were too many to send. */
class News(
    val id: Long,
    val at: String?,
    val title: String,
    val body: String,
    val path: String,
    val missed: Int,
) {
    companion object {
        fun from(text: String): News {
            val said = JSONObject(text)
            return News(
                id = said.getLong("id"),
                at = said.optString("at").ifEmpty { null },
                title = said.optString("title"),
                body = said.optString("body"),
                path = said.optString("path", "/"),
                missed = said.optInt("missed"),
            )
        }
    }
}

/**
 * This phone's one connection to Engage. It comes back by itself, telling Engage the last notification it showed, so
 * nothing is lost or repeated. Everything but the network's own callbacks runs on the main thread.
 */
class Link(
    private val sockets: WebSocket.Factory,
    private val server: String,
    private val device: Registration,
    private val main: Handler,
    private val events: Events,
) {
    interface Events {
        /** Called on the network's thread before anything else, so the phone stays awake to deal with it. */
        fun stirred()

        fun arrived(news: News)

        fun connected(isConnected: Boolean)

        fun removed()
    }

    private var socket: WebSocket? = null
    var isOpen = false
        private set
    private var failures = 0
    private val retry = Runnable(::connect)
    private val silent = Runnable(::restart)

    /** Makes sure the connection works. One that has died unnoticed doesn't answer, so it's replaced. */
    fun check() {
        val current = socket
        if (!isOpen || current == null) return restart()
        main.removeCallbacks(silent)
        if (current.send("ping")) main.postDelayed(silent, ANSWER_WITHIN_MS) else restart()
    }

    /** Connects again now. */
    fun restart() {
        stop()
        connect()
    }

    /** The phone is offline, which an idle connection wouldn't notice. */
    fun pause() {
        stop()
        events.connected(false)
    }

    fun stop() {
        main.removeCallbacks(retry)
        main.removeCallbacks(silent)
        val old = socket
        socket = null
        isOpen = false
        old?.cancel()
    }

    private fun connect() {
        val key = device.key ?: return lost(isRemoved = false)
        val request =
            Request
                .Builder()
                .url("$server/v1/devices/connect?after=${device.after}")
                .header("Authorization", "Bearer $key")
                .build()
        socket = sockets.newWebSocket(request, Listener())
    }

    private fun lost(isRemoved: Boolean) {
        stop()
        if (isRemoved) return events.removed()
        events.connected(false)
        val wait = FIRST_WAIT_MS shl (2 * failures)
        if (failures < LONGEST_AFTER) failures++
        main.postDelayed(retry, (wait * (1 + Math.random() * SPREAD)).toLong())
    }

    private fun take(text: String) {
        main.removeCallbacks(silent)
        if (text == "pong") return
        val news =
            try {
                News.from(text)
            } catch (_: JSONException) {
                return
            }
        val isTest = news.id == 0L
        if (!isTest && news.id <= device.after) return
        events.arrived(news)
        if (!isTest) device.after = news.id
    }

    private inner class Listener : WebSocketListener() {
        override fun onOpen(
            webSocket: WebSocket,
            response: Response,
        ) = on(webSocket) {
            isOpen = true
            failures = 0
            Log.i("Engage", "Connected")
            events.connected(true)
        }

        override fun onMessage(
            webSocket: WebSocket,
            text: String,
        ) = on(webSocket) { take(text) }

        override fun onClosing(
            webSocket: WebSocket,
            code: Int,
            reason: String,
        ) = on(webSocket) {
            Log.i("Engage", "The connection was closed: $code")
            lost(isRemoved = code == REMOVED)
        }

        override fun onFailure(
            webSocket: WebSocket,
            t: Throwable,
            response: Response?,
        ) {
            val isRemoved = response?.code == UNAUTHORISED
            on(webSocket) {
                Log.i("Engage", "The connection was lost: ${response?.code ?: t}")
                lost(isRemoved)
            }
        }

        /** Leaves out whatever a connection that's been replaced still has to say. */
        private fun on(
            webSocket: WebSocket,
            then: () -> Unit,
        ) {
            events.stirred()
            main.post { if (webSocket === socket) then() }
        }
    }
}
