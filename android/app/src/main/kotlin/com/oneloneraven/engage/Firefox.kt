package com.oneloneraven.engage

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast

private const val FIREFOX = "org.mozilla.firefox"
private const val APPROVALS = "coraxia.oneloneraven.com"

/**
 * Opens an address in Firefox, or the phone's own browser without it. The null session is what makes it open over the
 * app, so closing it comes back here.
 */
fun Activity.openInFirefox(address: Uri) {
    val view = Intent(Intent.ACTION_VIEW, returning(address)).addCategory(Intent.CATEGORY_BROWSABLE)
    view.putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) })
    if (canStart(Intent(view).setPackage(FIREFOX)) || canStart(view)) return
    Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show()
}

private fun Activity.canStart(intent: Intent): Boolean =
    try {
        startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    }

/** Asks Coraxia to come back to the app after an approval, and not to Engage in Firefox. */
private fun returning(address: Uri): Uri {
    if (address.host != APPROVALS || address.path != "/approve") return address
    return address.buildUpon().appendQueryParameter("app", "1").build()
}
