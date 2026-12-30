package com.oneloneraven.engage

import android.content.ContentValues
import android.content.Context
import android.provider.MediaStore
import android.webkit.URLUtil
import java.io.IOException

private const val OK = 200

/** Saves an attachment to the phone's Downloads, and returns its name there. */
fun saveToDownloads(
    context: Context,
    session: Session,
    path: String,
): String {
    val reply = session.send(path)
    if (reply.status != OK) throw IOException("The attachment answered ${reply.status}")
    val type = reply.header("Content-Type")
    val name = URLUtil.guessFileName(ENGAGE + path, reply.header("Content-Disposition"), type)
    val details =
        ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, type)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
    val resolver = context.contentResolver
    val file = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, details) ?: throw IOException("No Downloads")
    try {
        val target = resolver.openOutputStream(file) ?: throw IOException("No Downloads")
        target.use { reply.body.use { from -> from.copyTo(it) } }
    } catch (error: IOException) {
        resolver.delete(file, null, null)
        throw error
    }
    resolver.update(file, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
    return name
}
