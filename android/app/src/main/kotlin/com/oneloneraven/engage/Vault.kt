package com.oneloneraven.engage

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.ProviderException
import java.security.PublicKey
import java.security.UnrecoverableKeyException
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

private const val KEYSTORE = "AndroidKeyStore"
private const val WRAP = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding"
private const val SEAL = "AES/GCM/NoPadding"
private const val RSA_BITS = 2048
private const val AES_BITS = 256
private const val TAG_BITS = 128

/**
 * Keeps the sign-in encrypted. Saving needs only the public half of the key, so a renewed sign-in can be saved at any
 * time. Opening needs the private half, which never leaves the phone's keystore and works once per unlock.
 */
class Vault(
    private val file: File,
    private val alias: String = "sign-in",
) {
    private val oaep = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)

    val hasSignIn: Boolean get() = file.exists()

    /** @throws SignedOut when it can't be saved, as when the phone no longer has a screen lock */
    fun save(tokens: Tokens) =
        try {
            write(tokens)
        } catch (_: GeneralSecurityException) {
            throw SignedOut()
        } catch (_: ProviderException) {
            throw SignedOut()
        } catch (_: IOException) {
            throw SignedOut()
        }

    private fun write(tokens: Tokens) {
        val key = KeyGenerator.getInstance("AES").apply { init(AES_BITS) }.generateKey()
        val seal = Cipher.getInstance(SEAL).apply { init(Cipher.ENCRYPT_MODE, key) }
        val plain = JSONObject().put("access", tokens.access).put("refresh", tokens.refresh).toString()
        val sealed = seal.doFinal(plain.toByteArray())
        val wrap = Cipher.getInstance(WRAP).apply { init(Cipher.ENCRYPT_MODE, publicKey(), oaep) }
        val saved =
            JSONObject()
                .put("key", encode(wrap.doFinal(key.encoded)))
                .put("iv", encode(seal.iv))
                .put("data", encode(sealed))
        val next = File(file.path + ".new")
        next.writeText(saved.toString())
        if (!next.renameTo(file)) throw IOException("Couldn't save the sign-in")
    }

    /** For the unlock prompt to approve, or null when the phone's screen lock has changed and the key has gone. */
    fun lockedCipher(): Cipher? =
        try {
            val key = keystore().getKey(alias, null)
            key?.let { Cipher.getInstance(WRAP).apply { init(Cipher.DECRYPT_MODE, it, oaep) } }
        } catch (_: KeyPermanentlyInvalidatedException) {
            null
        } catch (_: UnrecoverableKeyException) {
            null
        }

    fun open(unlocked: Cipher): Tokens {
        val saved = JSONObject(file.readText())
        val key = SecretKeySpec(unlocked.doFinal(decode(saved.getString("key"))), "AES")
        val seal = Cipher.getInstance(SEAL)
        seal.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, decode(saved.getString("iv"))))
        val plain = JSONObject(seal.doFinal(decode(saved.getString("data"))).decodeToString())
        return Tokens(plain.getString("access"), plain.getString("refresh"))
    }

    fun clear() {
        file.delete()
        keystore().deleteEntry(alias)
    }

    private fun publicKey(): PublicKey {
        val existing = keystore().getCertificate(alias)?.publicKey ?: makeKey()
        // Outside the keystore, where its rule about unlocking doesn't apply to the public half.
        return KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(existing.encoded))
    }

    private fun makeKey(): PublicKey {
        val rules =
            KeyGenParameterSpec
                .Builder(alias, KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(RSA_BITS)
                .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
                .setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(
                    0,
                    KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
                ).setUnlockedDeviceRequired(true)
                .build()
        return KeyPairGenerator
            .getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE)
            .apply { initialize(rules) }
            .generateKeyPair()
            .public
    }

    private fun keystore() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun decode(text: String) = Base64.decode(text, Base64.NO_WRAP)
}
