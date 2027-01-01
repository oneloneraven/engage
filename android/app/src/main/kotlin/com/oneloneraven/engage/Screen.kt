package com.oneloneraven.engage

import android.app.Activity
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

private const val NOTICE_PADDING_DP = 12

/** Everything on the phone's screen: Engage's page, and what covers it. */
class Screen(
    private val activity: Activity,
    getUpdate: () -> Unit,
) {
    private val cover = Cover(activity)
    private val curtain = View(activity).apply { setBackgroundColor(activity.getColor(R.color.cover)) }
    private val noticeText = TextView(activity).apply { setText(R.string.update) }
    private val notice = notice(getUpdate)
    private val frame =
        FrameLayout(activity).apply {
            addView(cover)
            addView(curtain)
        }
    private val root = root()
    private var page: View? = null

    init {
        activity.setContentView(root)
        colour()
    }

    /** Goes behind everything else, unseen until it's revealed. */
    fun add(page: View) {
        page.visibility = View.INVISIBLE
        this.page = page
        frame.addView(page, 0)
    }

    fun cover(
        title: Int,
        detail: Int? = null,
        button: Int? = null,
        action: () -> Unit = {},
    ) {
        page?.visibility = View.INVISIBLE
        cover.say(title, detail, button, action)
        colour()
    }

    /** Holding the focus itself stops Android from giving it to the page's first link when the cover goes. */
    fun reveal() {
        root.requestFocus()
        cover.visibility = View.GONE
        page?.visibility = View.VISIBLE
        colour()
    }

    /** Hides everything while the app isn't in front, because the app switcher shows it as it is now. */
    fun draw(closed: Boolean) {
        curtain.visibility = if (closed) View.VISIBLE else View.GONE
        colour()
    }

    fun offerUpdate(isOffered: Boolean) {
        notice.visibility = if (isOffered) View.VISIBLE else View.GONE
    }

    /**
     * Matches the edges of the screen to what's on it: the app's own screens are always dark, and Engage follows the
     * phone. Called again when the phone turns dark or light, because starting again would lose a half-written reply.
     */
    fun colour() {
        activity.theme.rebase()
        val isCovered = isCovered()
        root.requestApplyInsets()
        root.setBackgroundColor(activity.getColor(if (isCovered) R.color.cover else R.color.background))
        noticeText.setTextColor(activity.getColor(if (isCovered) R.color.cover_text else R.color.text))
        val isDark = isCovered || activity.resources.configuration.isNightModeActive
        val light =
            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        activity.window.insetsController?.setSystemBarsAppearance(if (isDark) 0 else light, light)
    }

    private fun isCovered() = cover.visibility == View.VISIBLE || curtain.visibility == View.VISIBLE

    private fun root() =
        LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            isFocusableInTouchMode = true
            defaultFocusHighlightEnabled = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            addView(notice)
            addView(frame, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
            setOnApplyWindowInsetsListener { view, insets ->
                val bars = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
                // The keyboard for the phone's PIN isn't Engage's, so it doesn't move the cover.
                val edges = insets.getInsets(if (isCovered()) bars else bars or WindowInsets.Type.ime())
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
                WindowInsets.CONSUMED
            }
        }

    private fun notice(getUpdate: () -> Unit) =
        LinearLayout(activity).apply {
            val padding = (NOTICE_PADDING_DP * resources.displayMetrics.density).toInt()
            setPadding(padding, 0, padding, 0)
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            addView(noticeText, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            val download = Button(activity).apply { setText(R.string.download) }
            download.setOnClickListener { getUpdate() }
            addView(download)
        }
}
