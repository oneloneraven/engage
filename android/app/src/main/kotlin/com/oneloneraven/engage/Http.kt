package com.oneloneraven.engage

import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

private const val TIMEOUT_MS = 20_000
private const val FIRST_ERROR = 400

class Request(
    val url: String,
    val method: String = "GET",
    val headers: Map<String, String> = emptyMap(),
    val body: String? = null,
)

class Reply(
    val status: Int,
    val headers: Map<String, String>,
    val body: InputStream,
) {
    fun header(name: String): String? = headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value

    fun text(): String = body.use { it.readBytes().decodeToString() }
}

fun interface Http {
    /** Throws an IOException when there's no answer at all. */
    fun send(request: Request): Reply
}

/** Follows no redirects, so a sign-in is only ever sent to the address it was meant for. */
object PhoneHttp : Http {
    override fun send(request: Request): Reply {
        val connection = URL(request.url).openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.connectTimeout = TIMEOUT_MS
        connection.readTimeout = TIMEOUT_MS
        connection.requestMethod = request.method
        request.headers.forEach(connection::setRequestProperty)
        if (request.body != null) {
            connection.doOutput = true
            connection.outputStream.use { it.write(request.body.encodeToByteArray()) }
        }
        val status = connection.responseCode
        val headers =
            connection.headerFields.entries
                .filter { it.key != null }
                .associate { it.key to it.value.joinToString(", ") }
        val body = if (status >= FIRST_ERROR) connection.errorStream else connection.inputStream
        return Reply(status, headers, body ?: InputStream.nullInputStream())
    }
}
