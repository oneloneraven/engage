package com.oneloneraven.engage

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

private const val SECOND = 1_000_000_000L
private const val OPACITY = 3
private const val FRAME = SECOND / 60

@RunWith(AndroidJUnit4::class)
class FlockTest {
    /** `flock.txt` is what the website's `lib/flock.js` draws for its banner: x, y, size, opacity and angle. */
    @Test
    fun isTheWebsitesFlock() {
        val website =
            javaClass
                .getResource("/flock.txt")!!
                .readText()
                .trim()
                .lines()
                .map { it.split(" ") }
        val ours = flockSquares()
        assertEquals(website.size, ours.size)
        website.zip(ours).forEach { (numbers, square) ->
            val whole = square.run { listOf(x, y, size, angle) }
            assertEquals(numbers.filterIndexed { index, _ -> index != OPACITY }.map(String::toInt), whole)
            assertEquals(numbers[OPACITY].toDouble(), square.opacity, 0.00501)
        }
    }

    @Test
    fun crossesThePhoneInEighteenSecondsFromWhereItStood() {
        val flock = Flock(0)
        val height = 260f
        flock.drift(100 * SECOND, 400f, height)
        assertEquals(0f, flock.drifted)
        for (frame in 1..18 * 60) flock.drift(100 * SECOND + frame * FRAME, 400f, height)
        assertEquals(400f, flock.drifted, 1f)
        flock.drift(900 * SECOND, 400f, height)
        assertEquals(400f, flock.drifted, 1f)
    }

    @Test
    fun comesRoundAgain() {
        val flock = Flock(0)
        for (frame in 0..60 * 60) flock.drift(frame * FRAME, 400f, 260f)
        assertTrue(flock.drifted in 0f..1000f)
    }
}
