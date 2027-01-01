package com.oneloneraven.engage

private const val RELEASES = "https://github.com/oneloneraven/engage/releases/download"
private val RELEASE = Regex("v\\d+\\.\\d+\\.\\d+")

/**
 * Where to get the app that came with the release Engage is running, or null when this one is as new. GitHub's own
 * newest release isn't used, because it's published before its app is attached.
 */
fun updateAddress(
    newest: Int,
    release: String,
    installed: Int,
): String? = if (newest > installed && RELEASE.matches(release)) "$RELEASES/$release/engage.apk" else null
