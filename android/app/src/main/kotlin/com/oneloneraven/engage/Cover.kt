package com.oneloneraven.engage

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

private const val PADDING_DP = 32
private const val GAP_DP = 12
private const val TITLE_SP = 22f
private const val DETAIL_SP = 16f

/** The app's own screen: what it says instead of showing Engage. */
@SuppressLint("ViewConstructor")
class Cover(
    context: Context,
) : LinearLayout(context) {
    private val title = TextView(context).apply { textSize = TITLE_SP }
    private val detail = TextView(context).apply { textSize = DETAIL_SP }
    private val button = Button(context).apply { isAllCaps = false }

    init {
        orientation = VERTICAL
        gravity = Gravity.CENTER
        isClickable = true
        val padding = dp(PADDING_DP)
        setPadding(padding, padding, padding, padding)
        title.gravity = Gravity.CENTER
        title.isAccessibilityHeading = true
        detail.gravity = Gravity.CENTER
        listOf(title, detail, button).forEach { view ->
            val size = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT)
            size.topMargin = dp(GAP_DP)
            addView(view, size)
        }
    }

    fun say(
        titleText: Int,
        detailText: Int? = null,
        buttonText: Int? = null,
        action: () -> Unit = {},
    ) {
        title.setText(titleText)
        detail.text = detailText?.let(context::getString)
        detail.visibility = if (detailText == null) View.GONE else View.VISIBLE
        button.text = buttonText?.let(context::getString)
        button.visibility = if (buttonText == null) View.GONE else View.VISIBLE
        button.setOnClickListener { action() }
        visibility = View.VISIBLE
        title.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }

    /** The button is the other way round, so it stands out. */
    fun colour(
        text: Int,
        background: Int,
    ) {
        setBackgroundColor(background)
        title.setTextColor(text)
        detail.setTextColor(text)
        button.setTextColor(background)
        button.backgroundTintList = ColorStateList.valueOf(text)
    }

    private fun dp(size: Int) = (size * resources.displayMetrics.density).toInt()
}
