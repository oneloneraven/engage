package com.oneloneraven.engage

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

private const val WAIT_S = 10L
private const val EMAIL_PATH = "/api/items/i1/messages/m1/html"
private const val PAGE_POLICY =
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; " +
        "connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
private const val EMAIL_POLICY = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'"

/** Runs Engage's policies in the phone's own web view, with every answer passed on by the app. */
@RunWith(AndroidJUnit4::class)
class PageViewTest {
    private val test = InstrumentationRegistry.getInstrumentation()
    private val asked = CopyOnWriteArrayList<Request>()
    private val told = CopyOnWriteArrayList<String>()
    private val answers = mutableMapOf<String, Reply>()
    private var loaded = CountDownLatch(1)
    private lateinit var view: PageView

    private val events =
        object : PageView.Events {
            override fun openOutside(address: Uri) = note("outside $address")

            override fun download(path: String) = note("download $path")

            override fun signedOut() = note("signed out")

            override fun unreachable() = note("unreachable")

            override fun crashed() = note("crashed")

            override fun phone(
                ask: String,
                answer: (JSONObject) -> Unit,
            ) {
                note("phone $ask")
                answer(JSONObject().put("id", "phone-1"))
            }

            override fun loaded() = loaded.countDown()
        }

    private fun note(what: String) {
        told += what
    }

    private fun html(
        body: String,
        policy: String = PAGE_POLICY,
    ) = answer(200, body, "Content-Type" to "text/html; charset=utf-8", "Content-Security-Policy" to policy)

    private fun answer(
        status: Int,
        body: String,
        vararg headers: Pair<String, String>,
    ) = Reply(status, headers.toMap(), body.byteInputStream())

    private fun script(body: String) = answer(200, body, "Content-Type" to "text/javascript")

    private val http =
        Http { request ->
            asked += request
            answers[Uri.parse(request.url).path] ?: throw IOException("No answer")
        }

    @Before
    fun makeView() =
        test.runOnMainSync {
            val session = Session(http, "https://server.example", { throw SignedOut() }, {})
            session.open(Tokens("secret-token", "secret-renewal"))
            view = PageView(test.targetContext, session, events)
            // A scripted click isn't a tap, so it couldn't open a link that asks for a new tab.
            view.settings.javaScriptCanOpenWindowsAutomatically = true
        }

    @After
    fun destroyView() = test.runOnMainSync { view.destroy() }

    private fun show(path: String = "/") {
        loaded = CountDownLatch(1)
        test.runOnMainSync { view.show(path) }
        assertTrue("the page loads", loaded.await(WAIT_S, TimeUnit.SECONDS))
    }

    private fun run(code: String): String {
        val done = CountDownLatch(1)
        var result = ""
        test.runOnMainSync {
            view.evaluateJavascript(code) {
                result = it
                done.countDown()
            }
        }
        assertTrue(done.await(WAIT_S, TimeUnit.SECONDS))
        return result.trim('"')
    }

    private fun waitFor(
        what: String,
        isTrue: () -> Boolean,
    ) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(WAIT_S)
        while (!isTrue()) {
            assertTrue("Still waiting: $what", System.nanoTime() < end)
            Thread.sleep(50)
        }
    }

    @Test
    fun runsEngagesScriptsAndNoOthers() {
        answers["/"] =
            html(
                """<title>none</title><script>document.title = "inline"</script>
                <img src="x" onerror="document.title = 'handler'">
                <script src="https://elsewhere.example/a.js"></script><script src="/app.js"></script>""",
            )
        answers["/app.js"] = script("document.body.dataset.app = document.title")
        show()
        assertEquals("none", run("document.body.dataset.app"))
        assertEquals("none", run("document.title"))
        assertTrue(asked.all { it.url.startsWith("https://server.example/") })
    }

    @Test
    fun neverGivesThePageTheSignIn() {
        answers["/"] = html("<p>Engage</p>")
        answers["/api/echo"] = answer(200, "{}", "Content-Type" to "application/json")
        show()
        run("fetch('/api/echo').then(r => { window.seen = JSON.stringify([...r.headers]) + document.cookie })")
        waitFor("the answer") { run("window.seen ?? ''").contains("application/json") }
        assertEquals("false", run("(window.seen + Object.keys(window).join()).includes('secret')"))
        assertEquals("Bearer secret-token", asked.last { it.url.endsWith("/api/echo") }.headers["Authorization"])
    }

    @Test
    fun passesOnASaveAndItsAnswer() {
        answers["/"] = html("<p>Engage</p>")
        answers["/api/items/i1"] = answer(409, """{"error":"issue-exists"}""", "Content-Type" to "application/json")
        show()
        run(
            """fetch("/api/items/i1", { method: "PATCH", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ note: "café" }) })
            .then(async r => { window.seen = r.status + " " + r.ok + " " + (await r.json()).error })""",
        )
        waitFor("the answer") { run("window.seen ?? ''") == "409 false issue-exists" }
        val save = asked.single { it.method != "GET" }
        assertEquals("PATCH", save.method)
        assertEquals("""{"note":"café"}""", save.body)
    }

    @Test
    fun aSaveWithNoAnswerFailsAsItWouldInABrowser() {
        answers["/"] = html("<p>Engage</p>")
        show()
        run("fetch('/api/gone', { method: 'POST' }).catch(e => { window.seen = e.name })")
        waitFor("the failure") { run("window.seen ?? ''") == "TypeError" }
        run("fetch('https://elsewhere.example/', { method: 'POST' }).catch(e => { window.seen = 'other ' + e.name })")
        waitFor("the refusal") { run("window.seen") == "other TypeError" }
    }

    @Test
    fun letsThePageAskAboutThePhone() {
        answers["/"] = html("<p>Engage</p>")
        show()
        run("engagePhone.turnOn().then(phone => { window.seen = phone.id })")
        waitFor("the phone") { run("window.seen ?? ''") == "phone-1" }
        assertTrue("phone on" in told)
    }

    @Test
    fun anEmailRunsNoScript() {
        answers["/"] = html("""<iframe sandbox src="$EMAIL_PATH"></iframe>""")
        answers[EMAIL_PATH] =
            html("<h1>Hello</h1><script>fetch('/api/stolen')</script><img src='/api/stolen'>", EMAIL_POLICY)
        show()
        waitFor("the email") { asked.any { it.url.endsWith(EMAIL_PATH) } }
        Thread.sleep(500)
        assertTrue(asked.none { it.url.contains("stolen") })
    }

    @Test
    fun anEmailCouldNotReachTheAppEvenIfItRanScripts() {
        answers["/"] =
            html("""<script src="/app.js"></script><iframe sandbox="allow-scripts" src="$EMAIL_PATH"></iframe>""")
        answers["/app.js"] = script("addEventListener('message', e => { window.seen = e.data })")
        answers[EMAIL_PATH] =
            html(
                "<script>parent.postMessage('app: ' + typeof window.engageApp, '*')</script>",
                "sandbox allow-scripts; script-src 'unsafe-inline'",
            )
        show()
        waitFor("the frame's word") { run("window.seen ?? ''") == "app: undefined" }
    }

    @Test
    fun aFrameCanShowNothingButAnEmail() {
        answers["/"] = html("""<iframe src="/api/items"></iframe>""")
        answers["/api/items"] = html("items")
        show()
        assertTrue(asked.none { it.url.endsWith("/api/items") })
    }

    @Test
    fun downloadsAnAttachment() {
        answers["/"] = html("""<a id="a" href="/api/items/i1/attachments/a1" download>Attachment</a>""")
        answers["/api/items/i1/attachments/a1"] =
            answer(
                200,
                "file",
                "Content-Type" to "application/octet-stream",
                "Content-Disposition" to "attachment; filename=\"a.txt\"",
            )
        show()
        run("document.getElementById('a').click()")
        waitFor("the download") { "download /api/items/i1/attachments/a1" in told }
        assertEquals("$ENGAGE/", run("location.href"))
        assertEquals(listOf("download /api/items/i1/attachments/a1"), told.toList())
    }

    @Test
    fun opensEveryOtherLinkOutside() {
        answers["/"] = html("""<a id="a" href="https://github.com/x" target="_blank" rel="noopener">GitHub</a>""")
        show()
        run("document.getElementById('a').click()")
        waitFor("the link") { "outside https://github.com/x" in told }
        assertEquals("$ENGAGE/", run("location.href"))
    }

    @Test
    fun saysWhenEngageCantBeReachedOrTheSignInHasEnded() {
        show()
        waitFor("no answer") { "unreachable" in told }
        told.clear()
        answers["/"] = answer(401, "")
        show()
        waitFor("signed out") { told.toList() == listOf("signed out", "unreachable") }
    }

    @Test
    fun aServersErrorIsNeverShownAsThePage() {
        answers["/"] = answer(502, "Bad gateway", "Content-Type" to "text/html")
        show()
        waitFor("the error") { "unreachable" in told }
        assertEquals("false", run("document.body.innerText.includes('Bad gateway')"))
    }
}
