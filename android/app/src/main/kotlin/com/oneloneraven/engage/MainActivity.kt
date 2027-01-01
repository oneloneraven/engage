package com.oneloneraven.engage

import android.app.Activity
import android.app.ActivityManager.TaskDescription
import android.app.KeyguardManager
import android.content.Intent
import android.content.res.Configuration
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.util.concurrent.Executors

private const val LOCK_AFTER_MS = 60_000L
private const val OK = 200
private val PAGE = Regex("/(?!api(/|$))([a-z0-9-]+(/[A-Za-z0-9-]{1,64}){0,2})?")

class MainActivity :
    Activity(),
    PageView.Events {
    private lateinit var vault: Vault
    private lateinit var signIn: SignIn
    private lateinit var session: Session
    private lateinit var screen: Screen
    private lateinit var device: Device
    private lateinit var phone: PhoneNotifications
    private var page: PageView? = null

    private val background = Executors.newSingleThreadExecutor()
    private val clock = Handler(Looper.getMainLooper())
    private val forget = Runnable { session.lock() }
    private var leftAt: Long? = null
    private var unlocking = false
    private var signingIn = false
    private var failed = false
    private var next: String? = null
    private var update: String? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setRecentsScreenshotEnabled(false)
        setTaskDescription(TaskDescription.Builder().setBackgroundColor(getColor(R.color.cover)).build())
        vault = Vault(File(noBackupFilesDir, "sign-in"))
        signIn = SignIn(PhoneHttp, getSharedPreferences("sign-in", MODE_PRIVATE), BuildConfig.SERVER)
        session = Session(PhoneHttp, BuildConfig.SERVER, signIn::renew, vault::save)
        screen = Screen(this) { update?.let { openInFirefox(Uri.parse(it)) } }
        device = Device(this)
        phone = PhoneNotifications(this, session, device, background)
        onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::goBack)
        take(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
    }

    override fun onStart() {
        super.onStart()
        if (device.id != null) ConnectionService.start(this)
        clock.removeCallbacks(forget)
        val away = leftAt?.let { SystemClock.elapsedRealtime() - it }
        leftAt = null
        if (unlocking) return
        if (session.isOpen && away != null && away < LOCK_AFTER_MS) {
            if (next != null) showEngage() else page?.onResume()
            return
        }
        session.lock()
        unlock()
    }

    override fun onPause() {
        super.onPause()
        screen.draw(closed = true)
    }

    override fun onResume() {
        super.onResume()
        screen.draw(closed = false)
    }

    override fun onStop() {
        super.onStop()
        page?.onPause()
        if (!session.isOpen) return
        leftAt = SystemClock.elapsedRealtime()
        clock.postDelayed(forget, LOCK_AFTER_MS)
    }

    override fun onDestroy() {
        clock.removeCallbacks(forget)
        page?.destroy()
        background.shutdown()
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        screen.colour()
    }

    /** Firefox coming back from signing in, Coraxia sending the owner to a release, or a notification. */
    private fun take(intent: Intent) {
        val address = intent.data ?: return
        intent.data = null
        when {
            address.toString().startsWith("$SIGNED_IN?") -> {
                finishSigningIn(address)
            }

            PAGE.matches(address.schemeSpecificPart) -> {
                next = address.schemeSpecificPart
                if (session.isOpen && leftAt == null) showEngage()
            }
        }
    }

    private fun unlock() {
        if (signingIn) return
        if (!getSystemService(KeyguardManager::class.java).isDeviceSecure) {
            screen.cover(R.string.no_screen_lock, R.string.no_screen_lock_detail)
            return
        }
        if (!PageView.isSupported) return screen.cover(R.string.old_web_view, R.string.old_web_view_detail)
        if (!vault.hasSignIn) return askToSignIn()
        val cipher = vault.lockedCipher()
        if (cipher == null) {
            vault.clear()
            return askToSignIn()
        }
        screen.cover(R.string.locked, button = R.string.unlock, action = ::unlock)
        unlocking = true
        BiometricPrompt
            .Builder(this)
            .setTitle(getString(R.string.unlock_title))
            .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
            .setConfirmationRequired(false)
            .build()
            .authenticate(BiometricPrompt.CryptoObject(cipher), CancellationSignal(), mainExecutor, Unlocked())
    }

    private inner class Unlocked : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
            unlocking = false
            try {
                session.open(vault.open(checkNotNull(result.cryptoObject?.cipher)))
            } catch (_: GeneralSecurityException) {
                return forgetSignIn()
            } catch (_: JSONException) {
                return forgetSignIn()
            }
            showEngage()
        }

        override fun onAuthenticationError(
            code: Int,
            message: CharSequence,
        ) {
            unlocking = false
        }
    }

    private fun forgetSignIn() {
        session.lock()
        vault.clear()
        askToSignIn()
    }

    private fun askToSignIn() =
        screen.cover(R.string.signed_out, R.string.signed_out_detail, R.string.sign_in, ::startSigningIn)

    private fun startSigningIn() {
        screen.cover(R.string.working)
        inBackground(signIn::begin) { address ->
            askToSignIn()
            openInFirefox(address)
        }
    }

    private fun finishSigningIn(answer: Uri) {
        signingIn = true
        screen.cover(R.string.working)
        inBackground({ signIn.finish(answer)?.also(vault::save) }) { tokens ->
            signingIn = false
            if (tokens == null) return@inBackground unlock()
            session.open(tokens)
            offerNotifications()
            showEngage()
        }
    }

    /** Once, after the first sign-in, unless something else is waiting to be shown. */
    private fun offerNotifications() {
        if (device.wasOffered || next != null) return
        device.wasOffered = true
        next = "/settings"
    }

    private fun <T> inBackground(
        work: () -> T,
        then: (T) -> Unit,
    ) = background.execute {
        val result =
            try {
                Result.success(work())
            } catch (error: IOException) {
                Result.failure(error)
            } catch (error: JSONException) {
                Result.failure(error)
            } catch (error: SignedOut) {
                Result.failure(error)
            }
        runOnUiThread {
            if (isDestroyed) return@runOnUiThread
            result.onSuccess(then).onFailure {
                signingIn = false
                screen.cover(R.string.signed_out, R.string.sign_in_failed, R.string.sign_in, ::startSigningIn)
            }
        }
    }

    /** Wakes the page now rather than as the app opens: it refreshes as it wakes, and a locked app refuses that. */
    private fun showEngage() {
        val current = page
        current?.onResume()
        val path = next
        next = null
        if (current == null) {
            val made = PageView(this, session, this)
            page = made
            screen.add(made)
            screen.cover(R.string.working)
            made.show(path ?: "/")
            return
        }
        if (path != null || failed) {
            failed = false
            screen.cover(R.string.working)
            if (path != null) current.show(path) else current.reload()
            return
        }
        screen.reveal()
    }

    override fun loaded() {
        if (!session.isOpen || failed) return
        screen.reveal()
        checkForUpdate()
    }

    override fun signedOut() {
        if (session.isOpen) forgetSignIn()
    }

    override fun unreachable() {
        failed = true
        if (!session.isOpen) return
        screen.cover(R.string.unreachable, R.string.unreachable_detail, R.string.try_again, ::showEngage)
    }

    override fun crashed() = recreate()

    override fun openOutside(address: Uri) = openInFirefox(address)

    override fun phone(
        ask: String,
        answer: (JSONObject) -> Unit,
    ) = phone.ask(ask, answer)

    override fun onRequestPermissionsResult(
        code: Int,
        permissions: Array<out String>,
        results: IntArray,
    ) = phone.answered()

    @Deprecated("Android's own replacement needs AndroidX")
    override fun onActivityResult(
        code: Int,
        result: Int,
        data: Intent?,
    ) = phone.answered()

    override fun download(path: String) {
        background.execute {
            val said =
                try {
                    getString(R.string.saved, saveToDownloads(this, session, path))
                } catch (_: IOException) {
                    getString(R.string.not_saved)
                } catch (_: SignedOut) {
                    getString(R.string.not_saved)
                }
            runOnUiThread { Toast.makeText(this, said, Toast.LENGTH_LONG).show() }
        }
    }

    private fun checkForUpdate() {
        background.execute {
            val found =
                try {
                    val reply = session.send("/api/app")
                    val app = JSONObject(if (reply.status == OK) reply.text() else "{}")
                    updateAddress(app.optInt("version"), app.optString("release"), BuildConfig.VERSION_CODE)
                } catch (_: IOException) {
                    null
                } catch (_: JSONException) {
                    null
                } catch (_: SignedOut) {
                    null
                }
            runOnUiThread {
                update = found
                screen.offerUpdate(found != null)
            }
        }
    }

    private fun goBack() {
        val current = page
        if (current?.visibility == View.VISIBLE && current.canGoBack()) current.goBack() else moveTaskToBack(true)
    }
}
