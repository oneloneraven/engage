package com.oneloneraven.engage

import android.content.SharedPreferences
import android.net.Uri
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom

const val SIGNED_IN = "com.oneloneraven.engage:/signed-in"

private const val RANDOM_BYTES = 32
private const val OK = 200
private const val CREATED = 201
private const val FIRST_REFUSAL = 400
private const val LAST_REFUSAL = 499
private const val TIMED_OUT = 408
private const val TOO_MANY = 429

data class Tokens(
    val access: String,
    val refresh: String,
)

/** The sign-in has ended, and only the passkey can start another. */
class SignedOut : Exception()

/**
 * Signs in through Firefox with Access's managed OAuth. What's kept between leaving for Firefox and coming back opens
 * nothing by itself.
 */
class SignIn(
    private val http: Http,
    private val kept: SharedPreferences,
    private val server: String,
) {
    /** Registers the app, and returns the address to open in Firefox. */
    fun begin(): Uri {
        val details = serverDetails()
        val client = register(details.getString("registration_endpoint"))
        val verifier = random()
        val state = random()
        kept
            .edit()
            .putString("client", client)
            .putString("verifier", verifier)
            .putString("state", state)
            .putString("tokens", secure(details.getString("token_endpoint")))
            .apply()
        val challenge = encode(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        return Uri
            .parse(secure(details.getString("authorization_endpoint")))
            .buildUpon()
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("client_id", client)
            .appendQueryParameter("redirect_uri", SIGNED_IN)
            .appendQueryParameter("code_challenge", challenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .appendQueryParameter("state", state)
            .appendQueryParameter("resource", server)
            .build()
    }

    /** Null when the answer isn't to a sign-in this app started. */
    fun finish(answer: Uri): Tokens? {
        val state = kept.getString("state", null) ?: return null
        if (state != answer.getQueryParameter("state")) return null
        val verifier = kept.getString("verifier", null) ?: return null
        kept
            .edit()
            .remove("state")
            .remove("verifier")
            .apply()
        val code = answer.getQueryParameter("code") ?: throw SignedOut()
        return exchange(
            mapOf(
                "grant_type" to "authorization_code",
                "code" to code,
                "redirect_uri" to SIGNED_IN,
                "code_verifier" to verifier,
            ),
            previous = null,
        )
    }

    fun renew(refresh: String): Tokens =
        exchange(mapOf("grant_type" to "refresh_token", "refresh_token" to refresh), previous = refresh)

    private fun exchange(
        fields: Map<String, String>,
        previous: String?,
    ): Tokens {
        val all = fields + mapOf("client_id" to kept("client"), "resource" to server)
        val reply =
            http.send(
                Request(
                    kept("tokens"),
                    "POST",
                    mapOf("Content-Type" to "application/x-www-form-urlencoded", "Accept" to "application/json"),
                    all.entries.joinToString("&") { "${it.key}=${Uri.encode(it.value)}" },
                ),
            )
        val isTemporary = reply.status == TIMED_OUT || reply.status == TOO_MANY
        if (reply.status in FIRST_REFUSAL..LAST_REFUSAL && !isTemporary) throw SignedOut()
        if (reply.status != OK) throw IOException("The sign-in server answered ${reply.status}")
        val answer = JSONObject(reply.text())
        val refresh = answer.optString("refresh_token").ifEmpty { previous } ?: throw SignedOut()
        return Tokens(answer.getString("access_token"), refresh)
    }

    /** Engage's own refusal says where to sign in. */
    private fun serverDetails(): JSONObject {
        val hint = http.send(Request("$server/")).header("WWW-Authenticate").orEmpty()
        val resource =
            Regex("resource_metadata=\"([^\"]+)\"").find(hint)?.groupValues?.get(1)
                ?: throw IOException("Engage didn't say where to sign in")
        val issuer = Uri.parse(json(resource).getJSONArray("authorization_servers").getString(0))
        val path = issuer.path.orEmpty().trimEnd('/')
        return json("${issuer.scheme}://${issuer.authority}/.well-known/oauth-authorization-server$path")
    }

    private fun register(address: String): String {
        val app =
            JSONObject()
                .put("client_name", "Engage for Android")
                .put("redirect_uris", JSONArray().put(SIGNED_IN))
                .put("token_endpoint_auth_method", "none")
                .put("grant_types", JSONArray().put("authorization_code").put("refresh_token"))
                .put("response_types", JSONArray().put("code"))
        val reply =
            http.send(Request(secure(address), "POST", mapOf("Content-Type" to "application/json"), app.toString()))
        if (reply.status != OK && reply.status != CREATED) throw IOException("Registering answered ${reply.status}")
        return JSONObject(reply.text()).getString("client_id")
    }

    private fun json(address: String): JSONObject {
        val reply = http.send(Request(secure(address), headers = mapOf("Accept" to "application/json")))
        if (reply.status != OK) throw IOException("The sign-in server answered ${reply.status}")
        return JSONObject(reply.text())
    }

    private fun secure(address: String): String {
        if (!address.startsWith("https://") && server.startsWith("https://")) throw IOException("Not a secure address")
        return address
    }

    private fun kept(name: String): String = kept.getString(name, null) ?: throw SignedOut()

    private fun random() = encode(ByteArray(RANDOM_BYTES).also(SecureRandom()::nextBytes))

    private fun encode(bytes: ByteArray): String =
        Base64.encodeToString(
            bytes,
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
}
