package com.oneloneraven.engage

import android.app.KeyguardManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeFalse
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.GeneralSecurityException

@RunWith(AndroidJUnit4::class)
class VaultTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val file = File(context.cacheDir, "vault-test")
    private val vault = Vault(file, "vault-test")
    private val hasScreenLock = context.getSystemService(KeyguardManager::class.java).isDeviceSecure

    @After
    fun clear() = vault.clear()

    @Test
    fun withNoScreenLockItSavesNothingAndSaysTheSignInHasEnded() {
        assumeFalse(hasScreenLock)
        assertThrows(SignedOut::class.java) { vault.save(Tokens("secret-token", "secret-renewal")) }
        assertFalse(vault.hasSignIn)
        assertEquals(null, vault.lockedCipher())
    }

    @Test
    fun savesWithoutAnUnlockButOpensOnlyWithOne() {
        assumeTrue(hasScreenLock)
        vault.save(Tokens("secret-token", "secret-renewal"))
        assertTrue(vault.hasSignIn)
        assertFalse(file.readText().contains("secret"))
        val locked = vault.lockedCipher()
        assertNotNull(locked)
        assertThrows(GeneralSecurityException::class.java) { vault.open(locked!!) }
    }
}
