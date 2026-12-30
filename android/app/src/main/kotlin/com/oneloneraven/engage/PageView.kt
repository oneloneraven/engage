package com.oneloneraven.engage

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.concurrent.Executors

const val ENGAGE = "https://engage-app.oneloneraven.com"

private val EMAIL = Regex("/api/items/[^/]+/messages/[^/]+/html")
private val SAVES = setOf("POST", "PUT", "PATCH", "DELETE")
private const val FIRST_REDIRECT = 300
private const val LAST_REDIRECT = 399
private const val UNAVAILABLE = 503
private const val FORBIDDEN = 403
private const val SAVERS = 4

/**
 * Shows Engage's own pages. The app makes every request for them, so the page never holds the sign-in, and nothing but
 * Engage ever loads. Check [isSupported] before making one.
 */
@SuppressLint("ViewConstructor", "RequiresFeature")
class PageView(
    context: Context,
    private val session: Session,
    private val events: Events,
) : WebView(context) {
    interface Events {
        fun openOutside(address: Uri)

        fun download(path: String)

        fun signedOut()

        /** The page itself couldn't be shown. It also follows [signedOut] when that's why. */
        fun unreachable()

        fun loaded()

        /** The page asking about this phone's notifications, or to turn them "on" or "off". */
        fun phone(
            ask: String,
            answer: (JSONObject) -> Unit,
        )

        fun crashed()
    }

    private val main = context.mainExecutor
    private val savers = Executors.newFixedThreadPool(SAVERS)

    init {
        // Engage's screens need scripts. Its own policy, which is passed on, allows only Engage's.
        @SuppressLint("SetJavaScriptEnabled")
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.setGeolocationEnabled(false)
        CookieManager.getInstance().setAcceptCookie(false)
        webViewClient = Client()
        setDownloadListener { address, _, _, _, _ -> pathOnEngage(Uri.parse(address))?.let(events::download) }
        val engage = setOf(ENGAGE)
        WebViewCompat.addWebMessageListener(this, "engageApp", engage) { _, message, from, isMainFrame, reply ->
            if (isMainFrame && from.toString() == ENGAGE) save(message, reply)
        }
        val bridge = resources.openRawResource(R.raw.bridge).use { it.readBytes().decodeToString() }
        WebViewCompat.addDocumentStartJavaScript(this, bridge, engage)
    }

    fun show(path: String) = loadUrl(ENGAGE + path)

    override fun destroy() {
        savers.shutdown()
        super.destroy()
    }

    private fun save(
        message: WebMessageCompat,
        reply: JavaScriptReplyProxy,
    ) {
        val asked = JSONObject(message.data.orEmpty())
        val answer = JSONObject().put("id", asked.getInt("id"))
        if (asked.has("phone")) {
            events.phone(asked.getString("phone")) { reply.postMessage(answer.put("phone", it).toString()) }
            return
        }
        savers.execute {
            val method = asked.getString("method")
            val path = asked.getString("path")
            if (method in SAVES && path.startsWith("/api/")) {
                answering {
                    val body = if (asked.isNull("body")) null else asked.getString("body")
                    val result = session.send(path, method, body)
                    answer.put("body", result.text())
                    answer.put("type", result.header("Content-Type") ?: "application/json")
                    answer.put("status", result.status)
                }
            }
            main.execute { reply.postMessage(answer.toString()) }
        }
    }

    /** Null when there was no answer. */
    private fun <T> answering(ask: () -> T): T? =
        try {
            ask()
        } catch (_: SignedOut) {
            main.execute(events::signedOut)
            null
        } catch (_: IOException) {
            null
        }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest,
        ): Boolean {
            val path = pathOnEngage(request.url)
            if (path != null) {
                val isFile = request.isForMainFrame && path.startsWith("/api/")
                if (isFile) events.download(path)
                return isFile
            }
            if (request.isForMainFrame &&
                request.url.scheme in setOf("https", "mailto")
            ) {
                events.openOutside(request.url)
            }
            return true
        }

        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest,
        ): WebResourceResponse {
            val path = pathOnEngage(request.url)
            val accept = request.requestHeaders["Accept"]
            val isFrame = !request.isForMainFrame && accept.orEmpty().startsWith("text/html")
            val allowed = request.method == "GET" && (!isFrame || EMAIL.matches(request.url.path.orEmpty()))
            if (path == null || !allowed) return refusal(FORBIDDEN, "forbidden")
            val reply = answering { session.send(path, accept = accept) }
            val limit = if (request.isForMainFrame) Int.MAX_VALUE else LAST_REDIRECT
            if (reply == null || reply.status in FIRST_REDIRECT..limit) {
                reply?.body?.close()
                if (request.isForMainFrame) main.execute(events::unreachable)
                return refusal(UNAVAILABLE, "network")
            }
            return passedOn(reply)
        }

        override fun onPageFinished(
            view: WebView,
            url: String,
        ) = events.loaded()

        override fun onRenderProcessGone(
            view: WebView,
            detail: RenderProcessGoneDetail,
        ): Boolean {
            events.crashed()
            return true
        }
    }

    companion object {
        /** Whether this phone's web view can hand a page's saves to the app. Any from the last few years can. */
        val isSupported: Boolean
            get() =
                WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
                    WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

        /** The path and query of an address on Engage, or null for anywhere else. */
        fun pathOnEngage(address: Uri): String? {
            if (address.scheme != "https" || address.encodedAuthority != Uri.parse(ENGAGE).authority) return null
            val path = address.encodedPath.orEmpty().ifEmpty { "/" }
            return address.encodedQuery?.let { "$path?$it" } ?: path
        }

        private fun refusal(
            status: Int,
            code: String,
        ) = WebResourceResponse(
            "application/json",
            "utf-8",
            status,
            "Refused",
            mapOf("Cache-Control" to "no-store"),
            ByteArrayInputStream("""{"error":"$code"}""".toByteArray()),
        )

        /** Keeps the status and headers, so Engage's own policies still apply. */
        private fun passedOn(reply: Reply): WebResourceResponse {
            val type =
                reply
                    .header("Content-Type")
                    .orEmpty()
                    .split(";")
                    .map(String::trim)
            val charset = type.firstOrNull { it.startsWith("charset=", ignoreCase = true) }?.substringAfter("=")
            return WebResourceResponse(
                type.first().ifEmpty { "application/octet-stream" },
                charset,
                reply.status,
                "Answered",
                reply.headers,
                reply.body,
            )
        }
    }
}
