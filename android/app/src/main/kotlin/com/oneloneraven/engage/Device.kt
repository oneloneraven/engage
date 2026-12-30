package com.oneloneraven.engage

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val STORE = "AndroidKeyStore"
private const val ALIAS = "device"
private const val CIPHER = "AES/GCM/NoPadding"
private const val TAG_BITS = 128
private const val IV_BYTES = 12

/** What a phone connects with. */
interface Registration {
    val key: String?

    /** The last notification it showed. */
    var after: Long
}

/**
 * This phone's place among Engage's devices. Its key is kept encrypted, but needs no unlock, so notifications arrive
 * while the app is locked. It can do nothing but receive them.
 */
class Device(
    context: Context,
) : Registration {
    private val kept = context.getSharedPreferences("device", Context.MODE_PRIVATE)

    val id: String? get() = kept.getString("id", null)

    /** Null when this phone isn't registered, or can't decrypt it now: Android's key store can fail, then recover. */
    override val key: String?
        get() =
            try {
                kept.getString("key", null)?.let(::unseal)
            } catch (_: GeneralSecurityException) {
                null
            } catch (_: ProviderException) {
                null
            }

    override var after: Long
        get() = kept.getLong("after", 0)
        set(value) = kept.edit().putLong("after", value).apply()

    /** Whether the owner has been shown where to turn notifications on. */
    var wasOffered: Boolean
        get() = kept.getBoolean("offered", false)
        set(value) = kept.edit().putBoolean("offered", value).apply()

    fun save(
        id: String,
        key: String,
        after: Long,
    ) = kept
        .edit()
        .putString("id", id)
        .putString("key", seal(key))
        .putLong("after", after)
        .apply()

    fun clear() =
        kept
            .edit()
            .remove("id")
            .remove("key")
            .remove("after")
            .apply()

    private fun seal(key: String): String {
        val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, secret()) }
        return Base64.encodeToString(cipher.iv + cipher.doFinal(key.toByteArray()), Base64.NO_WRAP)
    }

    private fun unseal(sealed: String): String {
        val bytes = Base64.decode(sealed, Base64.NO_WRAP)
        val cipher = Cipher.getInstance(CIPHER)
        cipher.init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES))
        return cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES).decodeToString()
    }

    private fun secret(): SecretKey {
        val store = KeyStore.getInstance(STORE).apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val rules =
            KeyGenParameterSpec
                .Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build()
        return KeyGenerator
            .getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE)
            .apply { init(rules) }
            .generateKey()
    }
}
