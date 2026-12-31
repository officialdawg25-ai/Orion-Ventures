package ventures.orion.jarvis

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** Reads business information for the page. Only the addresses below can be reached, over https only, and the page can't add to them. */
object Reach {
    private val HOSTS = setOf(
        "api.github.com",
        "orion-ventures.officialdawg25.workers.dev",
        "vybe.officialdawg25.workers.dev",
        "learnora.officialdawg25.workers.dev",
        "cozywash.officialdawg25.workers.dev",
        "dawg.officialdawg25.workers.dev",
        "ocean-breeze.officialdawg25.workers.dev",
        "noctra-hours.pages.dev",
        "blbtppjqbpcuoivvqqhe.supabase.co",
        "ukgtcungmisthtmknxni.supabase.co",
        "gkloowmlfxfrwcxggnzl.supabase.co",
        "nfqnklejvxoymbuqwxzu.supabase.co",
        "rrvbhdpgcqhdlajlfnkd.supabase.co",
    )
    private const val LIMIT = 6_000_000
    fun open(address: String): URL {
        val u = URL(address)
        require(u.protocol == "https" && u.host in HOSTS && u.port == -1 && u.userInfo == null) { "That address is not on the list" }
        return u
    }
    fun request(address: String, method: String, headers: JSONObject, body: String?): JSONObject {
        val t = System.nanoTime()
        val c = open(address).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 12000; c.readTimeout = 20000; c.instanceFollowRedirects = false; c.useCaches = false
            require(method == "GET" || method == "POST") { "Only reading and signing in are possible" }
            c.requestMethod = method
            for (k in headers.keys()) c.setRequestProperty(k, headers.getString(k))
            if (c.getRequestProperty("user-agent") == null) c.setRequestProperty("user-agent", "Orion-JARVIS") // GitHub refuses requests without one
            if (body != null) { c.doOutput = true; c.outputStream.use { it.write(body.toByteArray()) } }
            val status = c.responseCode
            val text = (if (status < 400) c.inputStream else c.errorStream)?.use { i ->
                val out = java.io.ByteArrayOutputStream(); val b = ByteArray(16384)
                while (true) { val n = i.read(b); if (n < 0) break; out.write(b, 0, n); check(out.size() <= LIMIT) { "The answer was too large" } }
                out.toString("UTF-8")
            } ?: ""
            val back = JSONObject(); for (h in listOf("x-ratelimit-remaining", "x-ratelimit-reset")) back.put(h, c.getHeaderField(h) ?: "")
            return JSONObject().put("status", status).put("body", text).put("ms", (System.nanoTime() - t) / 1e6).put("headers", back)
        } finally { c.disconnect() }
    }
    /** Does the address answer, how fast, and with which status? Nothing of the page itself is kept. */
    fun probe(address: String): JSONObject {
        val t = System.nanoTime()
        val c = open(address).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 10000; c.readTimeout = 10000; c.instanceFollowRedirects = false; c.useCaches = false; c.setRequestProperty("user-agent", "Orion-JARVIS")
            val status = c.responseCode
            val ms = (System.nanoTime() - t) / 1e6
            // Read to the end, so that the next try can use the same connection.
            try { (if (status < 400) c.inputStream else c.errorStream)?.use { i -> val b = ByteArray(16384); var n = 0; while (n < 400_000) { val r = i.read(b); if (r < 0) break; n += r } } } catch (_: java.io.IOException) { }
            return JSONObject().put("status", status).put("ms", ms)
        } finally { /* kept open for the next try */ }
    }
}
