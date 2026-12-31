package ventures.orion.jarvis

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.provider.MediaStore
import org.json.JSONObject

/** Saves a report in the phone's Downloads and reads it back. Since Android 10 that needs no permission. */
object Reports {
    fun save(context: Context, name: String, html: String): JSONObject {
        val no = JSONObject().put("ok", false).put("verified", false)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return no.put("where", "Saving a report needs Android 10 or newer.")
        val r = context.contentResolver
        val v = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name.replace(Regex("[^\\w .-]"), "")); put(MediaStore.Downloads.MIME_TYPE, "text/html"); put(MediaStore.Downloads.RELATIVE_PATH, "Download/Orion JARVIS"); put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: return no.put("where", "Android didn't accept the file.")
        try {
            r.openOutputStream(u)!!.use { it.write(html.toByteArray()) }
            r.update(u, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            val back = r.openInputStream(u)!!.use { it.readBytes().decodeToString() }
            return JSONObject().put("ok", true).put("verified", back == html).put("where", "your Downloads, in the folder Orion JARVIS")
        } catch (e: java.io.IOException) { r.delete(u, null, null); return no.put("where", "The phone couldn't save it: ${e.message}") }
    }
}
