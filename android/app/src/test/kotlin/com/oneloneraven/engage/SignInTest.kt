package com.oneloneraven.engage

import android.content.Context
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException

private const val SERVER = "https://engage.example"
private const val LOGIN = "https://login.example"

@RunWith(AndroidJUnit4::class)
class SignInTest {
    private val kept =
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("test", Context.MODE_PRIVATE)

    private val refusal =
        { _: Request -> reply(401, "", "WWW-Authenticate" to "Bearer resource_metadata=\"$SERVER/.well-known/r\"") }
    private val resource = { _: Request -> reply(200, """{"authorization_servers":["$LOGIN/team"]}""") }

    private fun details(tokens: String = "$LOGIN/token") =
        { _: Request ->
            reply(
                200,
                """{"registration_endpoint":"$LOGIN/register","authorization_endpoint":"$LOGIN/start",
                "token_endpoint":"$tokens"}""",
            )
        }

    private val registered = { _: Request -> reply(201, """{"client_id":"app-1"}""") }

    private fun started(vararg after: (Request) -> Reply): Pair<SignIn, FakeHttp> {
        val http = FakeHttp(refusal, resource, details(), registered, *after)
        return SignIn(http, kept, SERVER) to http
    }

    private fun answer(
        address: Uri,
        code: String = "abc",
    ) = Uri.parse("$SIGNED_IN?code=$code&state=${address.getQueryParameter("state")}")

    @Test
    fun `asks Firefox to sign in to Engage only, with a challenge`() {
        val (signIn, http) = started()
        val address = signIn.begin()
        assertEquals("$LOGIN/.well-known/oauth-authorization-server/team", http.asked[2].url)
        assertEquals("login.example", address.host)
        assertEquals(SERVER, address.getQueryParameter("resource"))
        assertEquals(SIGNED_IN, address.getQueryParameter("redirect_uri"))
        assertEquals("S256", address.getQueryParameter("code_challenge_method"))
        assertEquals(43, address.getQueryParameter("code_challenge")?.length)
        assertEquals(SIGNED_IN, JSONObject(http.asked[3].body!!).getJSONArray("redirect_uris").getString(0))
    }

    @Test
    fun `exchanges the code once, and only for the sign-in it started`() {
        val (signIn, http) = started({ reply(200, """{"access_token":"a","refresh_token":"r"}""") })
        val address = signIn.begin()
        assertNull(signIn.finish(Uri.parse("$SIGNED_IN?code=stolen&state=other")))
        assertEquals(Tokens("a", "r"), signIn.finish(answer(address)))
        assertNull(signIn.finish(answer(address)))
        assertEquals(5, http.asked.size)
    }

    @Test
    fun `a refusal ends the sign-in, and trouble at the server doesn't`() {
        val (signIn, _) =
            started({ reply(400, """{"error":"invalid_grant"}""") }, { reply(500) }, { reply(429) }, { reply(408) })
        signIn.begin()
        assertThrows(SignedOut::class.java) { signIn.renew("r") }
        repeat(3) { assertThrows(IOException::class.java) { signIn.renew("r") } }
    }

    @Test
    fun `keeps the renewal token when it isn't replaced`() {
        val (signIn, _) = started({ reply(200, """{"access_token":"b"}""") })
        signIn.begin()
        assertEquals(Tokens("b", "r"), signIn.renew("r"))
    }

    @Test
    fun `never sends the sign-in to an address that isn't secure`() {
        val http = FakeHttp(refusal, resource, details(tokens = "http://login.example/token"), registered)
        assertThrows(IOException::class.java) { SignIn(http, kept, SERVER).begin() }
    }
}
