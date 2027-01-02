package ventures.orion.jarvis

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.view.FrameMetrics
import android.view.Gravity
import android.view.View
import android.view.ViewStructure
import android.view.Window
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.Lifecycle
import androidx.webkit.WebViewCompat
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

/**
 * Shows the interface, which is part of the app and not a website, and answers its requests.
 * The page can only ask for what is listed in [answer]. It cannot open other pages, and other pages cannot reach it.
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var phone: PhoneControl
    private lateinit var speaker: Speaker
    private lateinit var vault: KeyVault
    private lateinit var session: KeyVault
    private val work = Executors.newSingleThreadExecutor()
    private val net = Executors.newCachedThreadPool()
    private val speechThread = HandlerThread("speech").apply { start() }
    private val speech by lazy { Handler(speechThread.looper) }
    private var engine: SpeechEngine? = null
    @Volatile private var awayAt = 0L
    private var asking: Pair<PermissionRequest, List<String>>? = null
    private val ask = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { asking?.let { (r, _) -> decide(r) }; asking = null }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val root = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.background)) }
        setContentView(root)
        drawn.start(); window.addOnFrameMetricsAvailableListener(frames, Handler(drawn.looper))
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, i ->
            val b = i.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.updatePadding(b.left, b.top, b.right, b.bottom); WindowInsetsCompat.CONSUMED
        }
        val engineApp = WebViewCompat.getCurrentWebViewPackage(this)
        val version = engineApp?.versionName?.substringBefore('.')?.toIntOrNull() ?: 0
        Log.i(TAG, "Web view $version")
        if (version < 111) {
            root.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(48, 96, 48, 48)
                addView(TextView(context).apply { setText(R.string.old_webview); textSize = 18f; setTextColor(0xFFDFE9F0.toInt()) })
                addView(Button(context).apply {
                    setText(R.string.update_webview)
                    setOnClickListener {
                        val id = engineApp?.packageName ?: "com.google.android.webview"
                        for (u in listOf("market://details?id=$id", "https://play.google.com/store/apps/details?id=$id")) try { startActivity(Intent(Intent.ACTION_VIEW, u.toUri())); break } catch (_: ActivityNotFoundException) { }
                    }
                })
            })
            return
        }

        phone = PhoneControl(this) { i -> onMain { startActivity(i) } }
        speaker = Speaker(this, { id, on -> event(JSONObject().put("t", "tts").put("id", id).put("on", on)) }) { event(JSONObject().put("t", "tts").put("id", it).put("on", true).put("word", true)) }
        vault = KeyVault(this); session = KeyVault(this, "orion")
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        // Android's long screenshot calls into the app at a bad moment now and then, and that crashed it. The page scrolls inside itself, so nothing is lost.
        if (Build.VERSION.SDK_INT >= 31) root.scrollCaptureHint = View.SCROLL_CAPTURE_HINT_EXCLUDE or View.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS
        // An assistant app can ask for all text on the screen. That froze JARVIS for seconds, and figures of the companies are not for another app to read.
        web = object : WebView(this) { override fun onProvideVirtualStructure(structure: ViewStructure?) {} }.apply {
            setBackgroundColor(getColor(R.color.background)); overScrollMode = View.OVER_SCROLL_NEVER
            settings.apply {
                javaScriptEnabled = true; domStorageEnabled = true; mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false; allowContentAccess = false; setSupportMultipleWindows(false); textZoom = 100
            }
            webViewClient = Pages(); webChromeClient = Chrome()
            addJavascriptInterface(Native(), "JarvisNative")
        }
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        onBackPressedDispatcher.addCallback(this) { web.evaluateJavascript("!!(window.__jarvis&&window.__jarvis.back())") { if (it != "true") moveTaskToBack(true) } }
        web.loadUrl(HOME)
    }

    /**
     * Camera and microphone stop as soon as another app takes the screen. Android sends onStop only when that app has settled,
     * which can take seconds, so onPause counts. Not counted: our own permission question, and split screen, where JARVIS stays visible.
     */
    override fun onPause() { super.onPause(); awayAt = SystemClock.elapsedRealtime(); if (asking == null && !isInMultiWindowMode) away(true) }
    override fun onResume() { super.onResume(); away(false) }
    /** Something of Android's lies over the app, such as the notifications. Nothing is drawn underneath it. In split screen the app stays in view without the focus. */
    override fun onWindowFocusChanged(has: Boolean) { super.onWindowFocusChanged(has); if (::web.isInitialized) run("window.__jarvis&&window.__jarvis.covered(${!has && !isInMultiWindowMode})") }
    /**
     * How long Android needs for a whole picture of the app. The page can only time its own part. When it takes too long, the page is told, and it
     * asks for two pictures a second instead of thirty, so that taps are still answered while other apps need the processor.
     */
    private val drawn = HandlerThread("jarvis-frames")
    private var frameMs = 0.0
    private var strained = false
    private val frames = Window.OnFrameMetricsAvailableListener { _, m, _ ->
        frameMs += (minOf(m.getMetric(FrameMetrics.TOTAL_DURATION) / 1e6, 1000.0) - frameMs) * 0.2
        if (if (strained) frameMs < 50 else frameMs > 120) { strained = !strained; run("window.__jarvis&&window.__jarvis.strained($strained)") }
    }
    override fun onStop() { super.onStop(); speechWait.postDelayed(freeSpeech, 45_000); away(true); if (::web.isInitialized) web.onPause() }
    override fun onStart() { super.onStart(); speechWait.removeCallbacks(freeSpeech); if (freed) { freed = false; startSpeech(wake) }; if (::web.isInitialized) web.onResume() }
    /** Another app is in front. The speech models are given back, sooner when Android asks for memory, and loaded again on return. */
    private val speechWait = Handler(Looper.getMainLooper())
    private var freed = false
    @Volatile private var wake = 0.5f
    private val freeSpeech = Runnable {
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) || freed || !loaded) return@Runnable
        freed = true; loaded = false
        speech.post { engine?.close(); engine = null; Log.i(TAG, "Speech memory was given back"); event(JSONObject().put("t", "loading")) }
    }
    @Volatile private var loaded = false
    override fun onTrimMemory(level: Int) { super.onTrimMemory(level); if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) { speechWait.removeCallbacks(freeSpeech); freeSpeech.run() } }
    private fun away(on: Boolean) { if (!::web.isInitialized) return; if (on) speaker.hush(); run("window.__jarvis&&window.__jarvis.away($on)") }
    override fun onDestroy() {
        window.removeOnFrameMetricsAvailableListener(frames); drawn.quitSafely()
        super.onDestroy()
        if (::web.isInitialized) { web.destroy(); phone.close(); speaker.close() }
        speechWait.removeCallbacks(freeSpeech); speech.post { engine?.close(); engine = null }; speechThread.quitSafely(); work.shutdown(); net.shutdown()
    }

    // ---- the page
    private inner class Pages : WebViewClient() {
        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = r.url.toString() != HOME
        /** Every file comes from inside the app. Anything else is answered with "not found", so the page has no way out to the internet. */
        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
            if (r.url.scheme == "blob" || r.url.scheme == "data") return null
            val none = WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), "".byteInputStream())
            if (r.url.scheme != "https" || r.url.host != HOST || r.method !in setOf("GET", "HEAD")) return none
            val path = r.url.path.orEmpty().removePrefix("/")
            if (!path.startsWith("web/") || ".." in path) return none
            val body = try { assets.open(path) } catch (_: java.io.IOException) { return none }
            return WebResourceResponse(TYPES[path.substringAfterLast('.')] ?: "application/octet-stream", if (path.endsWith("html")) "utf-8" else null, 200, "OK", HEADERS, body)
        }
        override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean { Log.e(TAG, "The page process ended, crashed=${d.didCrash()}"); recreate(); return true }
    }
    private inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(r: PermissionRequest) {
            if (r.origin.host != HOST) { r.deny(); return }
            val need = r.resources.mapNotNull { NEEDS[it] }.filter { ContextCompat.checkSelfPermission(this@MainActivity, it) != PackageManager.PERMISSION_GRANTED }
            if (need.isEmpty()) decide(r) else { asking?.first?.deny(); asking = r to need; ask.launch(need.toTypedArray()) }
        }
        override fun onPermissionRequestCanceled(r: PermissionRequest) { if (asking?.first == r) asking = null }
    }
    private fun decide(r: PermissionRequest) {
        val ok = r.resources.filter { n -> NEEDS[n]?.let { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED } == true }
        if (ok.size == r.resources.size) r.grant(ok.toTypedArray()) else r.deny()
    }

    // ---- requests from the page
    private inner class Native {
        @JavascriptInterface fun call(id: Int, name: String, json: String) {
            val pool = if (name in SLOW) net else work
            pool.execute {
                val (ok, v) = try { true to answer(name, JSONObject(json)) } catch (e: Exception) { Log.w(TAG, "$name: ${e.javaClass.simpleName}"); false to (e.message ?: e.javaClass.simpleName) }
                run("window.__jarvis.done($id,$ok,${js(if (v is Unit) null else v)})")
            }
        }
        @JavascriptInterface fun audio(pcm16: String) { val s = SpeechEngine.pcm(Base64.decode(pcm16, Base64.NO_WRAP)); speech.post { guarded { engine?.audio(s) } } }
    }
    private fun answer(name: String, a: JSONObject): Any? = when (name) {
        "info" -> JSONObject().put("version", BuildConfig.VERSION_NAME).put("hasKey", vault.read() != null).put("model", Build.MODEL).put("android", Build.VERSION.RELEASE).put("voices", JSONArray(speaker.voices().map { it.name }))
        "stats" -> phone.stats()
        "getVolume" -> phone.getVolume(); "setVolume" -> phone.setVolume(a.getDouble("level")); "setMuted" -> phone.setMuted(a.getBoolean("muted"))
        "getBrightness" -> phone.getBrightness(); "setBrightness" -> phone.setBrightness(a.getDouble("level")); "askBrightness" -> phone.askBrightness()
        "getTorch" -> phone.getTorch(); "setTorch" -> phone.setTorch(a.getBoolean("on"))
        "apps" -> phone.apps(); "launch" -> { val t = SystemClock.elapsedRealtime(); phone.launch(a.getString("id")); left(t) }
        "openUrl" -> { phone.openUrl(a.getString("url")); true }
        "playing" -> phone.playing(); "media" -> phone.media(a.getString("action"))
        "timer" -> phone.timer(a.getInt("seconds")); "alarm" -> phone.alarm(a.getInt("hour"), a.getInt("minute")); "settings" -> phone.settings(a.getString("page"))
        "speak" -> speaker.say(a.getInt("id"), a.getString("text"), a.getDouble("rate").toFloat(), a.getString("voice")); "hush" -> speaker.hush()
        "speechStart" -> startSpeech(a.getDouble("wake").toFloat())
        "listen" -> speech.post { engine?.listen(a.getLong("ms")) }; "speaking" -> speech.post { engine?.speaking(a.getBoolean("on"), a.optBoolean("barge")) }; "speechReset" -> speech.post { engine?.reset() }
        "awake" -> onMain { val f = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON; if (a.getBoolean("on")) window.addFlags(f) else window.clearFlags(f) }
        "hide" -> onMain { moveTaskToBack(true) }
        "setKey" -> setKey(if (a.isNull("key")) null else a.getString("key"))
        "ai" -> {
            val id = a.getInt("id")
            fun tell(o: JSONObject) = event(o.put("t", "ai").put("id", id))
            Claude.message(id, checkNotNull(vault.read()) { "No API key is saved" }, a.getString("body"), a.getString("version"), a.getString("beta"), { s, h -> tell(JSONObject().put("head", JSONObject().put("status", s).put("headers", JSONObject(h)))) }, { tell(JSONObject().put("text", it)) })
            tell(JSONObject().put("end", true))
        }
        "aiStop" -> Claude.stop(a.getInt("id"))
        "reach" -> Reach.request(a.getString("url"), a.getString("method"), a.getJSONObject("headers"), if (a.has("body")) a.getString("body") else null)
        "probe" -> Reach.probe(a.getString("url"))
        "vaultLoad" -> session.read(); "vaultSave" -> session.save(if (a.isNull("v")) null else a.getString("v"))
        "saveReport" -> Reports.save(this, a.getString("name"), a.getString("html"))
        else -> throw IllegalArgumentException("Not allowed: $name")
    }
    private fun setKey(k: String?): JSONObject {
        val no = k?.let { Claude.problem(it) }
        if (no == null) vault.save(k)
        return JSONObject().put("ok", no == null).put("message", no ?: if (k == null) "Key removed." else "Key saved. AI conversation is ready.")
    }
    /** True once JARVIS has lost the screen to another app. */
    private fun left(since: Long): Boolean { repeat(40) { if (awayAt >= since) return true; Thread.sleep(100) }; return false }

    // ---- speech
    private fun startSpeech(wake: Float) {
        this.wake = wake
        speech.post {
            guarded {
                val t = SystemClock.elapsedRealtime()
                val e = engine ?: SpeechEngine(applicationContext, { phone.apps().let { a -> List(a.length()) { a.getJSONObject(it).getString("name") } } }) { x ->
                    event(when (x) { is SpeechEngine.Wake -> JSONObject().put("t", "wake"); is SpeechEngine.Active -> JSONObject().put("t", "vad").put("active", x.on); is SpeechEngine.Listening -> JSONObject().put("t", "listening").put("on", x.on); is SpeechEngine.Text -> JSONObject().put("t", "text").put("text", x.text) })
                }
                e.start(wake); engine = e; loaded = true
                val ms = SystemClock.elapsedRealtime() - t
                Log.i(TAG, "Speech is ready after $ms ms")
                event(JSONObject().put("t", "ready").put("ms", ms))
            }
        }
    }
    private fun guarded(f: () -> Unit) = try { f() } catch (e: Exception) { Log.e(TAG, "speech", e); event(JSONObject().put("t", "error").put("message", e.message ?: "Speech recognition stopped")); Unit }

    // ---- answers to the page
    private fun js(v: Any?): String = when (v) { null -> "null"; is String -> JSONObject.quote(v); else -> v.toString() }
    private fun event(o: JSONObject) = run("window.__jarvis.event($o)")
    private fun run(code: String) { runOnUiThread { if (!isDestroyed && ::web.isInitialized) web.evaluateJavascript(code, null) } } // there is no page when the web view is too old
    /** Runs on the main thread and waits, so that a failure reaches whoever asked. */
    private fun onMain(f: () -> Unit) {
        val r = java.util.concurrent.FutureTask { f() }
        runOnUiThread(r)
        try { r.get(5, TimeUnit.SECONDS) } catch (e: java.util.concurrent.ExecutionException) { throw e.cause ?: e }
    }

    companion object {
        const val TAG = "Jarvis"
        /** These wait for the internet or another app, so they don't hold up the rest. */
        private val SLOW = setOf("ai", "aiStop", "setKey", "launch", "info", "reach", "probe", "saveReport")
        /** A name that Android reserves for app content. It does not exist on the internet. */
        const val HOST = "appassets.androidplatform.net"
        const val HOME = "https://$HOST/web/index.html"
        private val NEEDS = mapOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE to Manifest.permission.CAMERA, PermissionRequest.RESOURCE_AUDIO_CAPTURE to Manifest.permission.RECORD_AUDIO)
        private val TYPES = mapOf("html" to "text/html", "js" to "text/javascript", "css" to "text/css", "wasm" to "application/wasm", "png" to "image/png", "woff2" to "font/woff2", "webmanifest" to "application/manifest+json")
        private val HEADERS = mapOf(
            "Content-Security-Policy" to "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; base-uri 'none'; form-action 'none'",
            "X-Content-Type-Options" to "nosniff",
        )
    }
}
