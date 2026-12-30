package com.oneloneraven.engage

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.ProviderException
import java.util.concurrent.Executor

private const val OK = 200
private const val CREATED = 201
private const val GONE = 404
private const val NAME_MAX = 60
private const val NOT_REGISTERED = "not-registered"

/** Answers Engage's Notifications page about this phone, and turns its notifications on and off. */
class PhoneNotifications(
    private val activity: Activity,
    private val session: Session,
    private val device: Device,
    private val background: Executor,
) {
    /** What to do once Android's own question on the screen has been answered. */
    private var then: (() -> Unit)? = null

    private val isBlocked get() = !activity.getSystemService(NotificationManager::class.java).areNotificationsEnabled()

    private val isLimited
        get() =
            !activity
                .getSystemService(PowerManager::class.java)
                .isIgnoringBatteryOptimizations(activity.packageName)

    fun ask(
        what: String,
        answer: (JSONObject) -> Unit,
    ) = when (what) {
        "on" -> turnOn(answer)
        "off" -> turnOff(answer)
        else -> answer(state())
    }

    /** Android's question has been answered, one way or the other. */
    fun answered() {
        val next = then
        then = null
        next?.invoke()
    }

    private fun state(error: String? = null) =
        JSONObject()
            .put("id", device.id.takeIf { device.key != null } ?: JSONObject.NULL)
            .put("isBlocked", isBlocked)
            .put("isLimited", isLimited)
            .put("error", error ?: JSONObject.NULL)

    private fun turnOn(answer: (JSONObject) -> Unit) {
        if (isBlocked) {
            then = { if (isBlocked) answer(state()) else register(answer) }
            activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
            return
        }
        register(answer)
    }

    private fun register(answer: (JSONObject) -> Unit) {
        if (device.id != null) return stayAwake(answer)
        background.execute {
            val isRegistered = isRegistered()
            activity.runOnUiThread { if (isRegistered) stayAwake(answer) else answer(state(NOT_REGISTERED)) }
        }
    }

    private fun isRegistered(): Boolean =
        try {
            val name = "${Build.MANUFACTURER} ${Build.MODEL}".take(NAME_MAX)
            val reply = session.send("/api/notifications/phones", "POST", JSONObject().put("name", name).toString())
            val made = JSONObject(reply.text())
            if (reply.status == CREATED) device.save(made.getString("id"), made.getString("key"), made.getLong("after"))
            reply.status == CREATED
        } catch (_: IOException) {
            false
        } catch (_: JSONException) {
            false
        } catch (_: SignedOut) {
            false
        } catch (_: GeneralSecurityException) {
            false
        } catch (_: ProviderException) {
            false
        }

    /** Without this, Android closes the connection whenever the phone sleeps. */
    @SuppressLint("BatteryLife")
    private fun stayAwake(answer: (JSONObject) -> Unit) {
        ConnectionService.start(activity)
        if (!isLimited) return answer(state())
        then = { answer(state()) }
        val address = Uri.parse("package:${activity.packageName}")
        activity.startActivityForResult(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, address), 0)
    }

    private fun turnOff(answer: (JSONObject) -> Unit) {
        val id = device.id ?: return answer(state())
        background.execute {
            val error =
                try {
                    val reply = session.send("/api/notifications/devices/$id", "DELETE")
                    reply.body.close()
                    if (reply.status == OK || reply.status == GONE) null else "network"
                } catch (_: IOException) {
                    "network"
                } catch (_: SignedOut) {
                    "network"
                }
            activity.runOnUiThread {
                if (error == null) {
                    device.clear()
                    ConnectionService.stop(activity)
                }
                answer(state(error))
            }
        }
    }
}
