package com.oneloneraven.engage

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class DeviceTest {
    private val context: Context = InstrumentationRegistry.getInstrumentation().context
    private val kept = context.getSharedPreferences("device", Context.MODE_PRIVATE)

    @After
    fun forget() = Device(context).clear()

    @Test
    fun remembersThePhoneWithoutKeepingItsKeyReadable() {
        Device(context).save("phone-1", "the-key", after = 12)
        val device = Device(context)
        assertEquals("phone-1", device.id)
        assertEquals("the-key", device.key)
        assertEquals(12L, device.after)
        assertFalse(kept.all.values.any { "the-key" in it.toString() })
    }

    @Test
    fun hasNoKeyWhenWhatWasKeptIsDamaged() {
        Device(context).save("phone-1", "the-key", after = 12)
        kept.edit().putString("key", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA").commit()
        assertNull(Device(context).key)
    }

    @Test
    fun forgetsThePhone() {
        val device = Device(context)
        device.save("phone-1", "the-key", after = 12)
        device.clear()
        assertNull(device.id)
        assertNull(device.key)
    }
}
