package com.oneloneraven.engage

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PathOnEngageTest {
    private fun path(address: String) = PageView.pathOnEngage(Uri.parse(address))

    @Test
    fun `gives the path and query on Engage`() {
        assertEquals("/", path(ENGAGE))
        assertEquals("/api/items?state=open&q=a%20b", path("$ENGAGE/api/items?state=open&q=a%20b"))
    }

    @Test
    fun `gives nothing for anywhere else`() {
        listOf(
            "http://engage-app.oneloneraven.com/",
            "https://engage.oneloneraven.com/",
            "https://engage-app.oneloneraven.com.evil.example/",
            "https://engage-app.oneloneraven.com@evil.example/",
            "https://engage-app.oneloneraven.com:8443/",
            "https://evil.example\\@engage-app.oneloneraven.com/",
            "file:///data/data/com.oneloneraven.engage/files/sign-in",
            "javascript:alert(1)",
        ).forEach { assertNull(it, path(it)) }
    }
}
