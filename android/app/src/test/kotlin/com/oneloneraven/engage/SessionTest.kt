package com.oneloneraven.engage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

private const val SERVER = "https://engage.example"

class SessionTest {
    private val saved = mutableListOf<Tokens>()
    private val renewals = AtomicInteger()

    private fun session(http: Http) =
        Session(http, SERVER, {
            renewals.incrementAndGet()
            Tokens("new", "$it+")
        }, saved::add).apply { open(Tokens("old", "r")) }

    private val byToken =
        Http { reply(if (it.headers["Authorization"] == "Bearer new") 200 else 401, it.headers["Authorization"]!!) }

    @Test
    fun `adds the sign-in to a request`() {
        val http = FakeHttp({ reply(200, "ok") })
        assertEquals("ok", session(http).send("/api/items", "POST", "{}").text())
        val asked = http.asked.single()
        assertEquals("$SERVER/api/items", asked.url)
        assertEquals("Bearer old", asked.headers["Authorization"])
        assertEquals("application/json", asked.headers["Content-Type"])
    }

    @Test
    fun `renews a sign-in that has run out, saves it and asks again`() {
        assertEquals("Bearer new", session(byToken).send("/").text())
        assertEquals(listOf(Tokens("new", "r+")), saved)
    }

    @Test
    fun `renews a sign-in when a page is sent to sign in instead`() {
        val byPage =
            Http { if (it.headers["Authorization"] == "Bearer new") reply(200, "page") else reply(302) }
        assertEquals("page", session(byPage).send("/", accept = "text/html").text())
        assertEquals(listOf(Tokens("new", "r+")), saved)
    }

    @Test
    fun `keeps the sign-in when Engage itself redirects`() {
        assertEquals(302, session { reply(302) }.send("/").status)
        assertEquals(1, renewals.get())
    }

    @Test
    fun `renews once for requests made together`() {
        val everyoneIn = CountDownLatch(8)
        val session =
            session { request ->
                if (request.headers["Authorization"] == "Bearer old") {
                    everyoneIn.countDown()
                    everyoneIn.await()
                }
                byToken.send(request)
            }
        val statuses = java.util.Collections.synchronizedList(mutableListOf<Int>())
        List(8) { thread { statuses += session.send("/").status } }.forEach(Thread::join)
        assertEquals(List(8) { 200 }, statuses.toList())
        assertEquals(1, renewals.get())
    }

    @Test
    fun `is signed out when a renewed sign-in is refused too`() {
        assertThrows(SignedOut::class.java) { session { reply(401) }.send("/") }
    }

    @Test
    fun `sends nothing while it's locked`() {
        val http = FakeHttp()
        val session = session(http)
        session.lock()
        assertFalse(session.isOpen)
        assertThrows(SignedOut::class.java) { session.send("/") }
        assertEquals(0, http.asked.size)
    }

    @Test
    fun `a renewal that finishes after locking doesn't unlock it`() {
        lateinit var session: Session
        session =
            Session(byToken, SERVER, {
                session.lock()
                Tokens("new", "r2")
            }, saved::add)
        session.open(Tokens("old", "r"))
        session.send("/")
        assertFalse(session.isOpen)
        assertEquals(listOf(Tokens("new", "r2")), saved)
    }

    @Test
    fun `never sends the sign-in anywhere but Engage`() {
        val http = FakeHttp()
        for (path in listOf("https://elsewhere.example/", "//elsewhere.example/", "@elsewhere.example/", "")) {
            assertThrows(IllegalArgumentException::class.java) { session(http).send(path) }
        }
        assertEquals(0, http.asked.size)
    }
}
