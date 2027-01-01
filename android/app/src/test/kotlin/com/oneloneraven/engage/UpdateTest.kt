package com.oneloneraven.engage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UpdateTest {
    @Test
    fun `gets a newer app from the release Engage is running`() =
        assertEquals(
            "https://github.com/oneloneraven/engage/releases/download/v0.73.0/engage.apk",
            updateAddress(newest = 5, release = "v0.73.0", installed = 4),
        )

    @Test
    fun `offers nothing when this app is as new`() {
        assertNull(updateAddress(newest = 4, release = "v0.73.0", installed = 4))
        assertNull(updateAddress(newest = 3, release = "v0.73.0", installed = 4))
    }

    @Test
    fun `offers nothing without a release to get it from`() {
        for (release in listOf("", "unreleased", "null", "v0.73", "v0.73.0/../../evil")) {
            assertNull(release, updateAddress(newest = 5, release = release, installed = 4))
        }
    }
}
