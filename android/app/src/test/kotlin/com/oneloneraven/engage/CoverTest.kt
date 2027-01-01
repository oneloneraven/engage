package com.oneloneraven.engage

import android.animation.ValueAnimator
import android.view.View
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

@RunWith(AndroidJUnit4::class)
class CoverTest {
    private val cover = Cover(ApplicationProvider.getApplicationContext())

    private fun animations(scale: Float) {
        ReflectionHelpers.callStaticMethod<Any?>(
            ValueAnimator::class.java,
            "setDurationScale",
            ClassParameter.from(Float::class.javaPrimitiveType, scale),
        )
    }

    @After
    fun restore() {
        animations(1f)
    }

    @Test
    fun driftsOnlyWhileLoading() {
        animations(1f)
        cover.say(R.string.locked, buttonText = R.string.unlock)
        assertFalse(cover.isDrifting)
        cover.say(R.string.working)
        assertTrue(cover.isDrifting)
        cover.say(R.string.unreachable, R.string.unreachable_detail, R.string.try_again)
        assertFalse(cover.isDrifting)
    }

    @Test
    fun staysStillWithAnimationsOff() {
        animations(0f)
        cover.say(R.string.working)
        assertFalse(cover.isDrifting)
    }

    @Test
    fun givesTheWordsTheirHeightBeforeTheRaven() {
        cover.say(R.string.signed_out, R.string.signed_out_detail, R.string.sign_in)
        val (raven, words) = (0 until 2).map(cover::getChildAt)

        fun measure(height: Int) =
            cover.measure(
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
            )
        measure(2000)
        val needed = words.measuredHeight
        assertTrue(raven.measuredHeight > 0)
        measure(needed + cover.paddingTop + cover.paddingBottom)
        assertEquals(needed, words.measuredHeight)
        assertEquals(0, raven.measuredHeight)
    }
}
