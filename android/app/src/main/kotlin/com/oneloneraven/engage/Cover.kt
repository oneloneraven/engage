package com.oneloneraven.engage

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

private const val PADDING_DP = 32
private const val RAVEN_DP = 170
private const val GAP_DP = 12
private const val FLOCK_DP = 380
private const val FLOCK_ABOVE_DP = 300
private const val TITLE_SP = 24f
private const val DETAIL_SP = 16f

/** The app's own screen: what it says instead of showing Engage. Always dark, whatever the phone is. */
@SuppressLint("ViewConstructor")
class Cover(
    context: Context,
) : LinearLayout(context) {
    private val flock = Flock(context.getColor(R.color.flock))
    private val raven =
        ImageView(context).apply {
            setImageResource(R.drawable.raven)
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        }
    private val title = TextView(context).apply { textSize = TITLE_SP }
    private val detail = TextView(context).apply { textSize = DETAIL_SP }
    private val button = Button(context).apply { isAllCaps = false }

    /** A missing button keeps its space, so the raven stays put when unlocking turns to loading. */
    private val words =
        LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, dp(PADDING_DP), 0, 0)
            listOf(title, detail, button).forEach { view ->
                val size = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT)
                size.topMargin = dp(GAP_DP)
                addView(view, size)
            }
        }
    private var isLoading = false

    /** The flock drifts only while something is loading, and never when Android's animations are off. */
    val isDrifting get() = isLoading && ValueAnimator.areAnimatorsEnabled()

    init {
        orientation = VERTICAL
        gravity = Gravity.CENTER
        isClickable = true
        val padding = dp(PADDING_DP)
        setPadding(padding, padding, padding, padding)
        val background = context.getColor(R.color.cover)
        val text = context.getColor(R.color.cover_text)
        setBackgroundColor(background)
        title.gravity = Gravity.CENTER
        title.setTypeface(title.typeface, Typeface.BOLD)
        title.isAccessibilityHeading = true
        detail.gravity = Gravity.CENTER
        title.setTextColor(text)
        detail.setTextColor(text)
        button.setTextColor(background)
        button.backgroundTintList = ColorStateList.valueOf(text)
        addView(raven, LayoutParams(dp(RAVEN_DP), dp(RAVEN_DP)))
        addView(words)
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
        button.visibility = if (buttonText == null) View.INVISIBLE else View.VISIBLE
        button.setOnClickListener { action() }
        visibility = View.VISIBLE
        title.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        isLoading = titleText == R.string.working
        invalidate()
    }

    /** The words come first: sideways, or with large text, the raven gets only the height they leave. */
    override fun onMeasure(
        widthMeasureSpec: Int,
        heightMeasureSpec: Int,
    ) {
        val width = MeasureSpec.getSize(widthMeasureSpec) - paddingLeft - paddingRight
        val height = MeasureSpec.getSize(heightMeasureSpec) - paddingTop - paddingBottom
        words.measure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.AT_MOST),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED),
        )
        val size = (height - words.measuredHeight).coerceIn(0, dp(RAVEN_DP))
        raven.layoutParams.width = size
        raven.layoutParams.height = size
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (isDrifting) flock.drift(System.nanoTime(), width.toFloat(), dp(FLOCK_DP).toFloat())
        flock.draw(canvas, height / 2f - dp(FLOCK_ABOVE_DP), width.toFloat(), dp(FLOCK_DP).toFloat())
        if (isDrifting) postInvalidateOnAnimation()
    }

    private fun dp(size: Int) = (size * resources.displayMetrics.density).toInt()
}
