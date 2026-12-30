package com.oneloneraven.engage

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

private const val STIRRED_MS = 10_000L
private const val CONNECT_WITHIN_S = 20L

/** Keeps this phone's connection to Engage open, with the app closed and the phone asleep. */
class ConnectionService :
    Service(),
    Link.Events {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var device: Device
    private lateinit var notices: Notices
    private lateinit var link: Link
    private var network: Network? = null

    private val client =
        OkHttpClient
            .Builder()
            .connectTimeout(CONNECT_WITHIN_S, TimeUnit.SECONDS)
            .readTimeout(CONNECT_WITHIN_S, TimeUnit.SECONDS)
            .build()

    /** A connection made over one network doesn't survive a move to another. */
    private val networks =
        object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(available: Network) {
                if (available == network) return
                network = available
                link.restart()
            }

            override fun onLost(lost: Network) {
                network = null
            }
        }

    override fun onCreate() {
        super.onCreate()
        device = Device(this)
        notices = Notices(this)
        Wake.again(this)
        link = Link(client, BuildConfig.PHONES, device, main, this)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(networks, main)
    }

    override fun onStartCommand(
        intent: Intent?,
        flags: Int,
        startId: Int,
    ): Int {
        if (!stayOpen() || device.id == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        link.check()
        return START_STICKY
    }

    private fun stayOpen(): Boolean =
        try {
            val notice = notices.connection(link.isOpen)
            startForeground(CONNECTION_NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            true
        } catch (error: ForegroundServiceStartNotAllowedException) {
            Log.w("Engage", "Android wouldn't let the connection start", error)
            false
        }

    override fun onDestroy() {
        link.stop()
        Wake.stop(this)
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(networks)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun stirred() = Wake.hold(this, STIRRED_MS)

    override fun arrived(news: News) = notices.show(news)

    override fun connected(isConnected: Boolean) = notices.showConnection(isConnected)

    override fun removed() {
        device.clear()
        notices.showRemoved()
        stopSelf()
    }

    companion object {
        fun start(context: Context) {
            try {
                context.startForegroundService(Intent(context, ConnectionService::class.java))
            } catch (error: ForegroundServiceStartNotAllowedException) {
                Log.w("Engage", "Android wouldn't let the connection start", error)
            }
        }

        fun stop(context: Context) = context.stopService(Intent(context, ConnectionService::class.java))
    }
}
