package ventures.orion.jarvis

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** The only place that uses the API key, and the only server it is ever sent to. */
object Claude {
    class Reply(val status: Int, val body: String, val headers: Map<String, String>)
    private fun request(path: String, key: String, body: String?, version: String, beta: String): Reply {
        val c = URL("https://api.anthropic.com$path").openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 15000; c.readTimeout = 60000; c.instanceFollowRedirects = false
            c.setRequestProperty("x-api-key", key); c.setRequestProperty("anthropic-version", version); c.setRequestProperty("content-type", "application/json")
            if (beta.isNotEmpty()) c.setRequestProperty("anthropic-beta", beta)
            if (body != null) { c.requestMethod = "POST"; c.doOutput = true; c.outputStream.use { it.write(body.toByteArray()) } }
            val status = c.responseCode
            val text = (if (status < 400) c.inputStream else c.errorStream)?.use { it.readBytes().decodeToString() } ?: ""
            return Reply(status, text, listOf("content-type", "request-id", "retry-after").mapNotNull { h -> c.getHeaderField(h)?.let { h to it } }.toMap())
        } finally { c.disconnect() }
    }
    fun message(key: String, body: String, version: String, beta: String) = request("/v1/messages" + if (beta.isEmpty()) "" else "?beta=true", key, body, version, beta)
    /** Null when the key works, otherwise what to tell the user. */
    fun problem(key: String): String? {
        val r = try { request("/v1/models?limit=1", key, null, "2023-06-01", "") } catch (_: java.io.IOException) { return "I couldn't reach Anthropic to check the key. Check your connection and try again." }
        return when (r.status) {
            200 -> null
            401 -> "Anthropic rejected that key."
            else -> "Anthropic answered with an error (${r.status}). ${try { JSONObject(r.body).getJSONObject("error").getString("message") } catch (_: org.json.JSONException) { "" }}".trim()
        }
    }
}
