package ventures.orion.jarvis

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** The only place that uses the API key, and the only server it is ever sent to. */
object Claude {
    class Reply(val status: Int, val body: String)
    private fun connect(path: String, key: String, version: String, beta: String) = (URL("https://api.anthropic.com$path").openConnection() as HttpURLConnection).apply {
        connectTimeout = 15000; readTimeout = 60000; instanceFollowRedirects = false
        setRequestProperty("x-api-key", key); setRequestProperty("anthropic-version", version); setRequestProperty("content-type", "application/json")
        if (beta.isNotEmpty()) setRequestProperty("anthropic-beta", beta)
    }
    private fun headers(c: HttpURLConnection) = listOf("content-type", "request-id", "retry-after").mapNotNull { h -> c.getHeaderField(h)?.let { h to it } }.toMap()
    private fun request(path: String, key: String, version: String, beta: String): Reply {
        val c = connect(path, key, version, beta)
        try {
            val status = c.responseCode
            val text = (if (status < 400) c.inputStream else c.errorStream)?.use { it.readBytes().decodeToString() } ?: ""
            return Reply(status, text)
        } finally { c.disconnect() }
    }
    private val open = java.util.concurrent.ConcurrentHashMap<Int, HttpURLConnection>()
    /** Passes the answer on while it is being written: first the status, then whole events as they arrive. */
    fun message(id: Int, key: String, body: String, version: String, beta: String, head: (Int, Map<String, String>) -> Unit, piece: (String) -> Unit) {
        val c = connect("/v1/messages" + if (beta.isEmpty()) "" else "?beta=true", key, version, beta)
        open[id] = c
        try {
            c.requestMethod = "POST"; c.doOutput = true; c.outputStream.use { it.write(body.toByteArray()) }
            val status = c.responseCode
            head(status, headers(c))
            (if (status < 400) c.inputStream else c.errorStream)?.bufferedReader()?.use { r ->
                val part = StringBuilder()
                while (true) {
                    val line = r.readLine() ?: break
                    part.append(line).append('\n')
                    if (line.isEmpty()) { piece(part.toString()); part.clear() }
                }
                if (part.isNotEmpty()) piece(part.toString())
            }
        } finally { open.remove(id); c.disconnect() }
    }
    /** Nobody is waiting for that answer any more. */
    fun stop(id: Int) { open.remove(id)?.disconnect() }
    /** Null when the key works, otherwise what to tell the user. */
    fun problem(key: String): String? {
        val r = try { request("/v1/models?limit=1", key, "2023-06-01", "") } catch (_: java.io.IOException) { return "I couldn't reach Anthropic to check the key. Check your connection and try again." }
        return when (r.status) {
            200 -> null
            401 -> "Anthropic rejected that key."
            else -> "Anthropic answered with an error (${r.status}). ${try { JSONObject(r.body).getJSONObject("error").getString("message") } catch (_: org.json.JSONException) { "" }}".trim()
        }
    }
}
