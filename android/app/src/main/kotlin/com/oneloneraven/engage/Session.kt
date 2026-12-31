package com.oneloneraven.engage

private const val UNAUTHORISED = 401
private const val FIRST_REDIRECT = 300
private const val LAST_REDIRECT = 399

/** The open sign-in. It's held in memory only while the app is unlocked, and adds itself to Engage's own requests. */
class Session(
    private val http: Http,
    private val server: String,
    private val renew: (String) -> Tokens,
    private val save: (Tokens) -> Unit,
) {
    @Volatile
    private var tokens: Tokens? = null

    val isOpen: Boolean get() = tokens != null

    fun open(tokens: Tokens) {
        this.tokens = tokens
    }

    fun lock() {
        tokens = null
    }

    /**
     * Sends a request to a path on Engage, renewing the sign-in when it has run out.
     * @throws SignedOut when it can't be renewed, or the app is locked
     */
    fun send(
        path: String,
        method: String = "GET",
        body: String? = null,
        accept: String? = null,
    ): Reply {
        require(path.startsWith("/") && !path.startsWith("//")) { "Not a path on Engage" }
        val used = tokens ?: throw SignedOut()
        val first = http.send(request(path, method, body, accept, used))
        // Access sends a page to its sign-in, and answers everything else with a 401.
        if (first.status != UNAUTHORISED && first.status !in FIRST_REDIRECT..LAST_REDIRECT) return first
        first.body.close()
        val second = http.send(request(path, method, body, accept, renewed(used)))
        if (second.status == UNAUTHORISED) throw SignedOut()
        return second
    }

    private fun request(
        path: String,
        method: String,
        body: String?,
        accept: String?,
        tokens: Tokens,
    ): Request {
        val headers =
            buildMap {
                put("Authorization", "Bearer ${tokens.access}")
                put("Accept", accept ?: "*/*")
                if (body != null) put("Content-Type", "application/json")
            }
        return Request(server + path, method, headers, body)
    }

    /** One request renews it, and any others that were waiting use the result. */
    @Synchronized
    private fun renewed(used: Tokens): Tokens {
        val now = tokens ?: throw SignedOut()
        if (now != used) return now
        val next = renew(used.refresh)
        save(next)
        if (tokens == used) tokens = next
        return next
    }
}
