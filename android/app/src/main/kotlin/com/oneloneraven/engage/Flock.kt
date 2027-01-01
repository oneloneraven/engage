package com.oneloneraven.engage

import android.graphics.Canvas
import android.graphics.Paint
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

private const val SEED = 7
private const val COUNT = 260
private const val WIDTH = 1000f
private const val HEIGHT = 260f
private const val OPAQUE = 255

/** The seconds a square takes to cross the screen. */
private const val CROSSING_S = 18f
private const val NANOS = 1_000_000_000f

/** A longer gap means it wasn't on the screen, so it carries on from where it was. */
private const val LONGEST_FRAME_S = 0.1f

data class Square(
    val x: Int,
    val y: Int,
    val size: Int,
    val opacity: Double,
    val angle: Int,
)

/** The website banner's squares, from the same numbers as its `lib/flock.js`, so the two are the same flock. */
@Suppress("MagicNumber")
fun flockSquares(
    seed: Int = SEED,
    count: Int = COUNT,
): List<Square> {
    val random = mulberry32(seed)

    fun between(
        low: Double,
        high: Double,
    ) = low + (high - low) * random()

    fun gaussian() = sqrt(-2 * ln(1 - random())) * cos(2 * PI * random())
    return List(count) {
        val t = random()
        Square(
            x = (t * WIDTH).roundToInt(),
            y = (120 + 70 * sin(3.1 * t) + 38 * gaussian() * (1 - 0.5 * t)).roundToInt(),
            size = (between(10.0, 22.0) * (1 - 0.4 * t)).roundToInt(),
            opacity = between(0.25, 0.9),
            angle = between(-12.0, 12.0).roundToInt(),
        )
    }
}

@Suppress("MagicNumber")
private fun mulberry32(seed: Int): () -> Double {
    var state = seed
    return {
        state += 0x6d2b79f5
        var value = (state xor (state ushr 15)) * (state or 1)
        value = value xor (value + (value xor (value ushr 7)) * (value or 61))
        ((value xor (value ushr 14)).toLong() and 0xffffffffL) / 4294967296.0
    }
}

/** Draws the flock in a band, standing still or drifting from right to left. */
class Flock(
    colour: Int,
) {
    private val squares = flockSquares()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colour }

    /** How far it has drifted, in its own units. */
    var drifted = 0f
        private set
    private var drawnAt = 0L

    /** Moves it on to `now`, in nanoseconds. */
    fun drift(
        now: Long,
        width: Float,
        height: Float,
    ) {
        val seconds = (now - drawnAt) / NANOS
        drawnAt = now
        if (seconds > LONGEST_FRAME_S) return
        drifted = (drifted + seconds * width / scale(width, height) / CROSSING_S) % WIDTH
    }

    fun draw(
        canvas: Canvas,
        top: Float,
        width: Float,
        height: Float,
    ) {
        val scale = scale(width, height)
        canvas.save()
        canvas.translate((width - WIDTH * scale) / 2, top + (height - HEIGHT * scale) / 2)
        canvas.scale(scale, scale)
        for (square in squares) {
            val x = square.x - drifted
            paint.alpha = (square.opacity * OPAQUE).roundToInt()
            draw(canvas, square, x)
            draw(canvas, square, x + WIDTH)
        }
        canvas.restore()
    }

    private fun draw(
        canvas: Canvas,
        square: Square,
        x: Float,
    ) {
        canvas.save()
        canvas.rotate(square.angle.toFloat(), x, square.y.toFloat())
        canvas.drawRect(x, square.y.toFloat(), x + square.size, square.y.toFloat() + square.size, paint)
        canvas.restore()
    }

    /** It always fills the band, as the website's does. */
    private fun scale(
        width: Float,
        height: Float,
    ) = max(width / WIDTH, height / HEIGHT)
}
