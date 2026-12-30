package com.oneloneraven.engage

import android.app.Activity
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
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
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.GeneralSecurityException
import java.util.concurrent.Executors

private const val LOCK_AFTER_MS = 60_000L
private const val FIREFOX = "org.mozilla.firefox"
private const val APPROVALS = "coraxia.oneloneraven.com"
private const val LATEST = "https://github.com/oneloneraven/engage/releases/latest/download/engage.apk"
private const val NOTICE_PADDING_DP = 12
private const val OK = 200
private val RELEASE = Regex("/releases/[A-Za-z0-9-]{1,64}")

class MainActivity :
    Activity(),
    PageView.Events {
    private lateinit var vault: Vault
    private lateinit var signIn: SignIn
    private lateinit var session: Session
    private lateinit var root: LinearLayout
    private lateinit var notice: LinearLayout
    private lateinit var noticeText: TextView
    private lateinit var frame: FrameLayout
    private lateinit var cover: Cover
    private lateinit var curtain: View
    private var page: PageView? = null

    private val background = Executors.newSingleThreadExecutor()
    private val clock = Handler(Looper.getMainLooper())
    private val forget = Runnable { session.lock() }
    private var leftAt: Long? = null
    private var unlocking = false
    private var signingIn = false
    private var failed = false
    private var next: String? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setRecentsScreenshotEnabled(false)
        vault = Vault(File(noBackupFilesDir, "sign-in"))
        signIn = SignIn(PhoneHttp, getSharedPreferences("sign-in", MODE_PRIVATE), BuildConfig.SERVER)
        session = Session(PhoneHttp, BuildConfig.SERVER, signIn::renew, vault::save)
        buildScreen()
        onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::goBack)
        take(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
    }

    override fun onStart() {
        super.onStart()
        clock.removeCallbacks(forget)
        page?.onResume()
        val away = leftAt?.let { SystemClock.elapsedRealtime() - it }
        leftAt = null
        if (unlocking) return
        if (session.isOpen && away != null && away < LOCK_AFTER_MS) return
        session.lock()
        unlock()
    }

    /** The app switcher shows the app as it is now, not only the blank picture it keeps for later. */
    override fun onPause() {
        super.onPause()
        curtain.visibility = View.VISIBLE
    }

    override fun onResume() {
        super.onResume()
        curtain.visibility = View.GONE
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
        colour()
    }

    /** Either Firefox coming back from signing in, or Coraxia sending the owner to a release. */
    private fun take(intent: Intent) {
        val address = intent.data ?: return
        intent.data = null
        when {
            address.toString().startsWith("$SIGNED_IN?") -> finishSigningIn(address)
            RELEASE.matches(address.path.orEmpty()) -> {
                next = address.path
                if (session.isOpen && leftAt == null) showEngage()
            }
        }
    }

    private fun unlock() {
        if (signingIn) return
        if (!getSystemService(KeyguardManager::class.java).isDeviceSecure) {
            cover(R.string.no_screen_lock, R.string.no_screen_lock_detail)
            return
        }
        if (!vault.hasSignIn) return askToSignIn()
        val cipher = vault.lockedCipher()
        if (cipher == null) {
            vault.clear()
            return askToSignIn()
        }
        cover(R.string.locked, button = R.string.unlock, action = ::unlock)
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
        cover(R.string.signed_out, R.string.signed_out_detail, R.string.sign_in, ::startSigningIn)

    private fun startSigningIn() {
        cover(R.string.working)
        inBackground(signIn::begin) { address ->
            askToSignIn()
            openInFirefox(address)
        }
    }

    private fun finishSigningIn(answer: Uri) {
        signingIn = true
        cover(R.string.working)
        inBackground({ signIn.finish(answer)?.also(vault::save) }) { tokens ->
            signingIn = false
            if (tokens == null) return@inBackground unlock()
            session.open(tokens)
            showEngage()
        }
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
                cover(R.string.signed_out, R.string.sign_in_failed, R.string.sign_in, ::startSigningIn)
            }
        }
    }

    private fun showEngage() {
        val current = page
        val path = next
        next = null
        if (current == null) {
            val made = PageView(this, session, this)
            made.visibility = View.INVISIBLE
            page = made
            frame.addView(made, 0)
            cover(R.string.working)
            made.show(path ?: "/")
            return
        }
        if (path != null || failed) {
            failed = false
            cover(R.string.working)
            if (path != null) current.show(path) else current.reload()
            return
        }
        reveal()
    }

    /** Holding the focus itself stops Android from giving it to the page's first link when the cover goes. */
    private fun reveal() {
        root.requestFocus()
        cover.visibility = View.GONE
        page?.visibility = View.VISIBLE
    }

    private fun cover(
        title: Int,
        detail: Int? = null,
        button: Int? = null,
        action: () -> Unit = {},
    ) {
        page?.visibility = View.INVISIBLE
        cover.say(title, detail, button, action)
    }

    override fun loaded() {
        if (!session.isOpen || failed) return
        reveal()
        checkForUpdate()
    }

    override fun signedOut() {
        if (session.isOpen) forgetSignIn()
    }

    override fun unreachable() {
        failed = true
        cover(R.string.unreachable, R.string.unreachable_detail, R.string.try_again, ::showEngage)
    }

    override fun crashed() = recreate()

    override fun openOutside(address: Uri) {
        val approving = address.host == APPROVALS && address.path == "/approve"
        openInFirefox(if (approving) address.buildUpon().appendQueryParameter("app", "1").build() else address)
    }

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

    /** The null session is what makes Firefox open the page over the app, so closing it comes back here. */
    private fun openInFirefox(address: Uri) {
        val view = Intent(Intent.ACTION_VIEW, address).addCategory(Intent.CATEGORY_BROWSABLE)
        view.putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) })
        try {
            startActivity(Intent(view).setPackage(FIREFOX))
        } catch (_: ActivityNotFoundException) {
            try {
                startActivity(view)
            } catch (_: ActivityNotFoundException) {
                Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun checkForUpdate() {
        background.execute {
            val newest =
                try {
                    val reply = session.send("/api/app")
                    if (reply.status == OK) JSONObject(reply.text()).getInt("version") else 0
                } catch (_: IOException) {
                    0
                } catch (_: JSONException) {
                    0
                } catch (_: SignedOut) {
                    0
                }
            runOnUiThread { notice.visibility = if (newest > BuildConfig.VERSION_CODE) View.VISIBLE else View.GONE }
        }
    }

    private fun goBack() {
        val current = page
        if (current?.visibility == View.VISIBLE && current.canGoBack()) current.goBack() else moveTaskToBack(true)
    }

    private fun buildScreen() {
        cover = Cover(this)
        curtain = View(this)
        frame =
            FrameLayout(this).apply {
                addView(cover)
                addView(curtain)
            }
        notice = updateNotice()
        root =
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                isFocusableInTouchMode = true
                defaultFocusHighlightEnabled = false
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                addView(notice)
                addView(frame, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
            }
        root.setOnApplyWindowInsetsListener { view, insets ->
            val taken = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
            val edges = insets.getInsets(taken)
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
            WindowInsets.CONSUMED
        }
        setContentView(root)
        colour()
    }

    private fun updateNotice() =
        LinearLayout(this).apply {
            val padding = (NOTICE_PADDING_DP * resources.displayMetrics.density).toInt()
            setPadding(padding, 0, padding, 0)
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            noticeText = TextView(context).apply { setText(R.string.update) }
            addView(noticeText, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            val download = Button(context).apply { setText(R.string.download) }
            download.setOnClickListener { openInFirefox(Uri.parse(LATEST)) }
            addView(download)
        }

    /** Called again when the phone turns dark or light, because starting again would lose a half-written reply. */
    private fun colour() {
        theme.rebase()
        val background = getColor(R.color.background)
        root.setBackgroundColor(background)
        curtain.setBackgroundColor(background)
        cover.colour(getColor(R.color.text), background)
        noticeText.setTextColor(getColor(R.color.text))
        val isNight = resources.configuration.isNightModeActive
        val light =
            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(if (isNight) 0 else light, light)
    }
}
