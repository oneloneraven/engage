package com.oneloneraven.engage

import android.os.Handler
import android.os.Looper
import androidx.test.ext.junit.runners.AndroidJUnit4
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import java.io.IOException
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class LinkTest {
    private class FakeSocket(
        val request: Request,
        val listener: WebSocketListener,
    ) : WebSocket {
        val sent = mutableListOf<String>()
        var isCancelled = false

        fun open() = listener.onOpen(this, answer(101))

        fun say(text: String) = listener.onMessage(this, text)

        fun refuse(status: Int) = listener.onFailure(this, IOException("refused"), answer(status))

        fun drop() = listener.onFailure(this, IOException("dropped"), null)

        private fun answer(status: Int) =
            Response
                .Builder()
                .request(request)
                .protocol(Protocol.HTTP_1_1)
                .code(status)
                .message("")
                .build()

        override fun request() = request

        override fun queueSize() = 0L

        override fun send(text: String) = sent.add(text)

        override fun send(bytes: ByteString) = false

        override fun close(
            code: Int,
            reason: String?,
        ) = true

        override fun cancel() {
            isCancelled = true
        }
    }

    private val made = mutableListOf<FakeSocket>()
    private val told = mutableListOf<String>()
    private val device =
        object : Registration {
            override var key: String? = "the-key"
            override var after = 7L
        }
    private val events =
        object : Link.Events {
            override fun stirred() = Unit

            override fun arrived(news: News) {
                told += "${news.id} ${news.title}${news.missed}"
            }

            override fun connected(isConnected: Boolean) {
                told += if (isConnected) "connected" else "not connected"
            }

            override fun removed() {
                told += "removed"
            }
        }
    private val sockets = WebSocket.Factory { request, listener -> FakeSocket(request, listener).also(made::add) }
    private val link = Link(sockets, "https://phones.example", device, Handler(Looper.getMainLooper()), events)

    private fun settle(seconds: Long = 0) = shadowOf(Looper.getMainLooper()).idleFor(seconds, TimeUnit.SECONDS)

    private fun connect(): FakeSocket {
        link.check()
        made.last().open()
        settle()
        told.clear()
        return made.last()
    }

    @Test
    fun saysWhoItIsAndWhatItLastShowed() {
        link.check()
        val asked = made.single().request
        assertEquals("https://phones.example/v1/devices/connect?after=7", asked.url.toString())
        assertEquals("Bearer the-key", asked.header("Authorization"))
    }

    @Test
    fun showsEachNotificationOnceAndRemembersIt() {
        val socket = connect()
        socket.say("""{"id":8,"title":"Release waiting","body":"Climbing Logbook","path":"/releases/R1"}""")
        socket.say("""{"id":8,"title":"Release waiting","body":"Climbing Logbook","path":"/releases/R1"}""")
        socket.say("""{"id":31,"missed":23}""")
        settle()
        assertEquals(listOf("8 Release waiting0", "31 23"), told)
        assertEquals(31L, device.after)
    }

    @Test
    fun showsATestWithoutForgettingItsPlace() {
        connect().say("""{"id":0,"title":"Test from Engage","body":"","path":"/notifications"}""")
        settle()
        assertEquals(listOf("0 Test from Engage0"), told)
        assertEquals(7L, device.after)
    }

    @Test
    fun ignoresWhatItCannotRead() {
        val socket = connect()
        socket.say("not json")
        settle()
        assertTrue(told.isEmpty())
        assertEquals(1, made.size)
    }

    @Test
    fun comesBackAfterADropAndWaitsLongerEachTime() {
        connect().drop()
        settle()
        assertEquals(listOf("not connected"), told)
        settle(seconds = 2)
        assertEquals(2, made.size)
        made.last().drop()
        settle(seconds = 3)
        assertEquals(2, made.size)
        settle(seconds = 2)
        assertEquals(3, made.size)
    }

    @Test
    fun replacesAConnectionThatHasDiedUnnoticed() {
        val socket = connect()
        link.check()
        assertEquals(listOf("ping"), socket.sent)
        settle(seconds = 21)
        assertTrue(socket.isCancelled)
        assertEquals(2, made.size)
    }

    @Test
    fun keepsAConnectionThatAnswers() {
        val socket = connect()
        link.check()
        socket.say("pong")
        settle(seconds = 60)
        assertEquals(1, made.size)
    }

    @Test
    fun ignoresAConnectionItHasReplaced() {
        val old = connect()
        link.restart()
        old.drop()
        old.say("""{"id":9,"title":"Late"}""")
        settle()
        assertTrue(told.isEmpty())
        assertEquals(2, made.size)
    }

    @Test
    fun stopsOnceThePhoneHasBeenRemoved() {
        connect().refuse(status = 401)
        settle(seconds = 600)
        assertEquals(listOf("removed"), told)
        assertEquals(1, made.size)
    }

    @Test
    fun stopsWhenRemovedWhileConnected() {
        val socket = connect()
        socket.listener.onClosing(socket, 4001, "removed")
        settle(seconds = 600)
        assertEquals(listOf("removed"), told)
        assertEquals(1, made.size)
    }

    @Test
    fun keepsTryingWhileThePhoneCannotReadItsKey() {
        device.key = null
        link.check()
        assertEquals(listOf("not connected"), told)
        device.key = "the-key"
        settle(seconds = 2)
        assertEquals(1, made.size)
    }

    @Test
    fun saysSoAndWaitsWhileOffline() {
        val socket = connect()
        link.pause()
        settle(seconds = 600)
        assertEquals(listOf("not connected"), told)
        assertTrue(socket.isCancelled)
        assertEquals(1, made.size)
    }

    @Test
    fun keepsTryingWhenEngageIsBusy() {
        connect().refuse(status = 503)
        settle(seconds = 2)
        assertEquals(2, made.size)
    }
}
