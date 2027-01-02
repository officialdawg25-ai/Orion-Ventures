package ventures.orion.jarvis

import android.graphics.Bitmap
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Test
import org.junit.runners.MethodSorters
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The installed app on an Android system: real WebView, real models, and Android's own answer to "did it change?". */
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class AppTest {
    private val ins = InstrumentationRegistry.getInstrumentation()
    private val ctx = ins.targetContext
    private val again = InstrumentationRegistry.getArguments().getString("again") != null
    private val audio = ctx.getSystemService(AudioManager::class.java)
    private lateinit var app: ActivityScenario<MainActivity>
    private lateinit var activity: MainActivity

    @Before fun open() {
        for (p in listOf("CAMERA", "RECORD_AUDIO")) ins.uiAutomation.grantRuntimePermission(ctx.packageName, "android.permission.$p")
        sh("appops set ${ctx.packageName} WRITE_SETTINGS allow")
        app = ActivityScenario.launch(MainActivity::class.java)
        app.onActivity { activity = it }
        until("the interface", 90) { js("!!document.querySelector('.boot,.hud')") == "true" }
        js("window.__say=[];window.__ex=[];window.jarvis.on(p=>{if(p.ch==='turn'&&p.v.role==='assistant')__say.push(p.v.text);if(p.ch==='turn'&&p.v.role==='user')__say.push('HEARD '+p.v.text);if(p.ch==='exec')__ex.push(p.v.tool+':'+p.v.status)});window.jarvis.saveSettings({onboarded:true,voice:{...{allowed:true,listenOnStart:false,honorific:''}}});1")
        until("the command centre", 120) { js("!!document.querySelector('.hud')") == "true" }
        js("[...document.querySelectorAll('.onboarding button')].at(-1)?.click()")
    }
    @After fun close() = app.close()

    private fun sh(c: String): String = ParcelFileDescriptor.AutoCloseInputStream(ins.uiAutomation.executeShellCommand(c)).use { it.readBytes().decodeToString().trim() }
    private fun find(v: ViewGroup): WebView? { for (i in 0 until v.childCount) { val c = v.getChildAt(i); if (c is WebView) return c; if (c is ViewGroup) find(c)?.let { return it } }; return null }
    private fun js(code: String): String {
        var r = "null"; val l = CountDownLatch(1)
        // Not through ActivityScenario: it waits for a still screen, and this one shows live video.
        activity.runOnUiThread { find(activity.window.decorView as ViewGroup)!!.evaluateJavascript(code) { r = it; l.countDown() } }
        assertTrue("page did not answer", l.await(20, TimeUnit.SECONDS)); return r
    }
    private fun until(what: String, seconds: Int = 20, f: () -> Boolean) { val end = SystemClock.elapsedRealtime() + seconds * 1000L; while (!f()) { if (SystemClock.elapsedRealtime() > end) { shot("failed"); throw AssertionError("Timed out waiting for $what. Page: ${try { js("document.body.innerText.slice(0,900)+JSON.stringify([window.__say,window.__ex])") } catch (_: Throwable) { "away" }}") }; Thread.sleep(150) } }
    private fun said() = JSONArray(js("window.__say")).let { a -> List(a.length()) { a.getString(it) } }
    private fun did() = JSONArray(js("window.__ex")).let { a -> List(a.length()) { a.getString(it) } }
    private fun ask(t: String): String { js("window.__say=[];void window.jarvis.hear(${JSONObject.quote(t)})"); until("an answer to: $t", 25) { said().any { !it.startsWith("HEARD") } }; return said().last() }
    private fun shot(n: String) { val b = ins.uiAutomation.takeScreenshot() ?: return; File(ctx.getExternalFilesDir(null), "$n.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 90, it) } }
    private fun level() = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
    private fun note(s: String) { Log.i("JarvisTest", s) }

    @Test fun a_startsWithEverythingWorking() {
        val checks = arrayOfNulls<String>(1)
        js("window.jarvis.boot().then(b=>{window.__b=JSON.stringify(b.checks)});1"); until("the self-test", 120) { checks[0] = js("window.__b||null"); checks[0] != "null" }
        val l = JSONArray(JSONArray("[${checks[0]}]").getString(0)); note("checks $l")
        for (i in 0 until l.length()) { val c = l.getJSONObject(i); if (c.getString("name") in setOf("Phone control", "Phone sensors", "Speech recognition", "Activity log")) assertTrue(c.toString(), c.getBoolean("ok")) }
        assertFalse(js("document.body.innerText").contains("this computer")); shot("1-home")
    }
    @Test fun b_changesTheRealVolume() {
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        assertTrue(ask("set the volume to 80 percent").contains("Volume is at")); assertEquals(Math.round(max * 0.8f), level())
        ask("set the volume to 20 percent"); assertEquals(Math.round(max * 0.2f), level())
        ask("mute"); assertTrue(audio.isStreamMute(AudioManager.STREAM_MUSIC)); ask("unmute"); assertFalse(audio.isStreamMute(AudioManager.STREAM_MUSIC))
    }
    /** A recording of a person saying "Jarvis, increase the volume" goes in as microphone sound; the phone's volume has to go up. */
    @Test fun c_obeysAVoice() {
        until("speech recognition", 90) { js("document.querySelector('.state')?.innerText") != "\"Loading speech recognition\"" }
        ask("set the volume to 30 percent"); val before = level(); js("window.__say=[];window.__ex=[]")
        val b = ctx.assets.open("check.wav").use { it.readBytes() }; val pcm = b.copyOfRange(44, b.size) + ByteArray(48000)
        js("window.jarvis.boot().then(()=>{window.__r=1});1"); until("models", 120) { js("window.__r||0") == "1" }
        val t = SystemClock.elapsedRealtime()
        for (i in pcm.indices step 6400) js("JarvisNative.audio('${Base64.encodeToString(pcm.copyOfRange(i, minOf(i + 6400, pcm.size)), Base64.NO_WRAP)}')")
        until("the volume to rise", 40) { level() > before }; until("the action to be recorded") { did().any { it == "volume.change:succeeded" } }
        note("voice: ${said()} ${did()} after ${SystemClock.elapsedRealtime() - t} ms"); assertTrue(said().any { it.startsWith("HEARD") && it.contains("volume", true) })
    }
    @Test fun d_changesBrightnessAndAsksFirst() {
        assertTrue(ask("set brightness to 60 percent").contains("60 percent")); assertEquals(153, Settings.System.getInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS))
    }
    @Test fun e_switchesTheTorch() {
        val cams = ctx.getSystemService(CameraManager::class.java); val r = ask("turn on the flashlight"); note("torch: $r")
        val has = cams.cameraIdList.any { cams.getCameraCharacteristics(it).get(android.hardware.camera2.CameraCharacteristics.FLASH_INFO_AVAILABLE) == true }
        if (has) { assertEquals("Flashlight on.", r); assertEquals("Flashlight off.", ask("turn off the flashlight")) } else assertTrue(r, r.contains("no flashlight"))
    }
    @Test fun f_opensAnotherAppAndKnowsIt() {
        js("window.__ex=[];void window.jarvis.run('app.launch',{name:'Settings'},'ui')")
        until("Settings to be in front") { sh("dumpsys activity activities").lines().any { ("ResumedActivity" in it) && "com.android.settings" in it } }
        until("JARVIS to notice") { did().contains("app.launch:succeeded") }; sh("am start -n ${ctx.packageName}/.MainActivity"); until("JARVIS again") { js("document.hidden") == "false" }
    }
    @Test fun g_startsATimerInTheClock() { val r = ask("set a timer for 10 minutes"); note("timer: $r"); assertTrue(r, r.contains("10 minutes") || r.contains("no clock app")); sh("am start -n ${ctx.packageName}/.MainActivity") }
    @Test fun g2_setsAnAlarmTheClockKnowsAbout() {
        val r = ask("set an alarm for 6 45 in the morning"); note("alarm: $r"); assertTrue(r, r.contains("6:45") || r.contains("no clock app"))
        if (!r.contains("no clock app")) { until("Android to hold the alarm") { sh("dumpsys alarm").contains("deskclock") }; note("alarm next: ${sh("settings get system next_alarm_formatted")} ${ctx.getSystemService(android.app.AlarmManager::class.java).nextAlarmClock?.triggerTime}") }
        sh("am start -n ${ctx.packageName}/.MainActivity")
    }
    /** Another player is running. "Next song" and "pause" have to reach it, the way a headset button would. */
    @Test fun g3_controlsMusic() {
        val got = java.util.Collections.synchronizedList(mutableListOf<String>()); val rate = 44100; val tone = ShortArray(rate) { (Math.sin(it * 0.06) * 3000).toInt().toShort() }
        val track = android.media.AudioTrack.Builder().setAudioAttributes(android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(android.media.AudioFormat.Builder().setSampleRate(rate).setEncoding(android.media.AudioFormat.ENCODING_PCM_16BIT).setChannelMask(android.media.AudioFormat.CHANNEL_OUT_MONO).build()).setTransferMode(android.media.AudioTrack.MODE_STATIC).setBufferSizeInBytes(tone.size * 2).build()
        track.write(tone, 0, tone.size); track.setLoopPoints(0, tone.size, -1)
        val thread = android.os.HandlerThread("player").apply { start() }; val s = android.media.session.MediaSession(ctx, "test player")
        fun state(p: Boolean) = s.setPlaybackState(android.media.session.PlaybackState.Builder().setActions(android.media.session.PlaybackState.ACTION_PLAY_PAUSE or android.media.session.PlaybackState.ACTION_PLAY or android.media.session.PlaybackState.ACTION_PAUSE or android.media.session.PlaybackState.ACTION_SKIP_TO_NEXT).setState(if (p) android.media.session.PlaybackState.STATE_PLAYING else android.media.session.PlaybackState.STATE_PAUSED, 0, 1f).build())
        s.setCallback(object : android.media.session.MediaSession.Callback() {
            override fun onSkipToNext() { got += "next" }
            override fun onPause() { got += "pause"; track.pause(); state(false) }
            override fun onPlay() { got += "play"; track.play(); state(true) }
        }, android.os.Handler(thread.looper))
        try {
            state(true); s.isActive = true; track.play(); until("music") { audio.isMusicActive }
            val a = ask("next song"); until("the player to skip") { "next" in got }; val b = ask("pause the music"); until("the player to pause") { "pause" in got }; until("silence") { !audio.isMusicActive }
            val c = ask("play some music"); until("the player to play") { "play" in got }; note("music: $a | $b | $c | $got")
        } finally { s.release(); track.release(); thread.quitSafely() }
    }
    @Test fun h_seesThroughTheCamera() {
        js("window.jarvis.saveSettings({camera:{allowed:true}}).then(()=>[...document.querySelectorAll('.dock button')].find(b=>/holo/i.test(b.textContent)).click());1"); until("the holo desk") { js("!!document.querySelector('.holo')") == "true" }
        until("the camera to start with the desk", 60) { js("document.querySelector('.sensor').textContent") == "\"Camera on\"" }
        // The desk keeps its windows between starts, so the second time this one is already there.
        if (again) until("the window that was open last time") { js("!!document.querySelector('[data-panel=tracking]')") == "true" }
        else { js("document.querySelector('button[aria-label=Menu]').click()"); until("the list of tools") { js("(()=>{const b=[...document.querySelectorAll('.sheet .tools button')].find(b=>b.textContent.includes('Tracking'));b?.click();return !!b})()") == "true" } }; until("hand tracking to measure frames", 90) { js("document.body.innerText").contains("frames a second") }
        note("tracking: ${js("[...document.querySelectorAll('.panel .foot')].map(e=>e.innerText).join()")}"); note("h: tracking measured"); if (!again) { shot("2-holo"); note("h: picture taken") }
        note("h: in front: ${sh("dumpsys window").lines().firstOrNull { "mCurrentFocus" in it }?.trim()}"); sh("input keyevent KEYCODE_BACK"); note("h: back pressed"); until("back to close the desk") { js("!!document.querySelector('.hud')") == "true" }; note("h: desk closed")
    }
    /** While the notifications lie over the app, it draws nothing underneath them. */
    @Test fun h4_restsWhileItIsCovered() {
        val look = "document.body.classList.contains('covered')"
        until("the app in front") { js(look) == "false" }
        sh("cmd statusbar expand-notifications"); try { until("the page to know it is covered") { js(look) == "true" } } finally { sh("cmd statusbar collapse") }
        until("the page to know it is in view again") { js(look) == "false" }
    }
    /** Where something on the page is, in the screen's own pixels, for a real finger. */
    private fun spot(sel: String, fx: Double = 0.5, fy: Double = 0.5): Pair<Int, Int> {
        val at = IntArray(2); val l = CountDownLatch(1); activity.runOnUiThread { find(activity.window.decorView as ViewGroup)!!.getLocationOnScreen(at); l.countDown() }; l.await(5, TimeUnit.SECONDS)
        val a = JSONArray(js("(()=>{const r=document.querySelector(${JSONObject.quote(sel)}).getBoundingClientRect();return [(r.x+r.width*$fx)*devicePixelRatio,(r.y+r.height*$fy)*devicePixelRatio]})()"))
        return (a.getDouble(0) + at[0]).toInt() to (a.getDouble(1) + at[1]).toInt()
    }
    private fun tap(sel: String) { val (x, y) = spot(sel); sh("input tap $x $y") }
    private fun views() = js("[...document.querySelectorAll('.panel.view')].length").toInt()
    /** The presentation, with what the real internet says about the companies right now, moved by real touches. */
    @Test fun h2_presentsTheCompanies() {
        js("window.__desk=[];window.jarvis.on(p=>{if(p.ch==='desk')__desk.push(p.v.t)});window.__say=[];void window.jarvis.hear('show me VYBE')"); val t = SystemClock.elapsedRealtime()
        until("the presentation to open") { views() == 1 }; note("desk: a window after ${SystemClock.elapsedRealtime() - t} ms")
        until("the first picture", 40) { js("document.querySelectorAll('.part.ready').length").toInt() > 0 }; note("desk: a picture after ${SystemClock.elapsedRealtime() - t} ms"); shot("5-desk")
        until("a source with its time", 40) { js("[...document.querySelectorAll('.sources')].map(e=>e.innerText).join(' ')").contains(Regex("\\d\\d?:\\d\\d")) }
        until("the end of the presentation", 90) { js("!document.querySelector('.presence.presenting,.presence.speaking,.presence.processing')") == "true" }
        note("desk said: ${said()}"); note("desk sources: ${js("[...document.querySelectorAll('.sources')].map(e=>e.innerText.replace(/\\s+/g,' ')).join(' | ')")}")
        js("window.__say=[];void window.jarvis.hear('what about Learnora')"); until("both companies in one place", 40) { js("document.body.innerText").contains("Learnora") && said().isNotEmpty() }
        // Stop at once, and nothing more is said.
        js("window.jarvis.interrupt();window.__say=[]"); Thread.sleep(2500); assertTrue("it went on: ${said()}", said().isEmpty())
        // A finger takes the window by its title and moves it, then the finger closes it.
        val before = js("Math.round(document.querySelector('.panel.view').getBoundingClientRect().y)").toInt(); val (x, y) = spot(".panel.view h2"); sh("input swipe $x $y ${x + 20} ${y + 260} 700")
        until("the window to move") { js("Math.round(document.querySelector('.panel.view').getBoundingClientRect().y)").toInt() > before + 20 }; shot("6-desk-moved")
        val n = views(); tap(".panel.view button[aria-label^=Close]"); until("the window to close") { views() < n }
    }
    @Test fun h3_savesAReportInDownloads() {
        js("window.__say=[];void window.jarvis.hear('show VYBE')"); until("something to export", 60) { js("document.querySelectorAll('.part.ready').length").toInt() > 0 }; js("window.jarvis.interrupt()"); Thread.sleep(500)
        val r = ask("export this report"); note("report: $r")
        if (android.os.Build.VERSION.SDK_INT < 29) { assertTrue(r, r.contains("Android 10")); return }
        assertTrue(r, r.contains("Downloads")); val l = sh("ls -R /sdcard/Download"); note("report file: $l"); assertTrue(l, l.contains(".html"))
    }
    @Test fun i2_readsOnlyFromTheKnownAddresses() {
        for (u in listOf("http://api.github.com/", "https://example.com/", "https://api.github.com:8443/", "https://api.github.com@example.com/", "https://api.github.com.example.com/", "file:///etc/hosts")) assertTrue(u, runCatching { Reach.open(u) }.isFailure)
        assertTrue(runCatching { Reach.request("https://api.github.com/", "DELETE", JSONObject(), null) }.isFailure); val p = Reach.probe("https://vybe.officialdawg25.workers.dev/"); note("probe: $p"); assertTrue(p.getInt("status") in 200..499)
    }
    /** The answer's status arrives before its text, and a refused key is reported as refused. */
    @Test fun j2_passesAnAnswerOnInPieces() {
        val got = mutableListOf<String>(); try { Claude.message(1, "sk-ant-api03-not-a-key", "{}", "2023-06-01", "", { s, _ -> got += "head $s" }, { got += it }) } catch (e: java.io.IOException) { note("no way to Anthropic: $e"); return }
        note("ai: $got"); assertEquals("head 401", got.first()); assertTrue(got.drop(1).joinToString("").contains("authentication_error"))
    }
    @Test fun k2_keepsTheSignInApartFromTheKey() {
        val a = KeyVault(ctx); val b = KeyVault(ctx, "orion"); try { b.save("{\"refresh\":\"test-only\"}"); assertEquals(null, a.read()); assertEquals("{\"refresh\":\"test-only\"}", KeyVault(ctx, "orion").read()); assertFalse(File(ctx.dataDir, "shared_prefs/vault.xml").readText().contains("test-only")) } finally { b.save(null) }
        js("window.__k='';window.jarvis.signIn('nobody@example.com','wrong-password').then(r=>window.__k=r.ok+' '+r.message)"); until("an answer", 40) { js("window.__k") != "\"\"" }; note("sign-in: ${js("window.__k")}"); assertTrue(js("window.__k").startsWith("\"false")); assertEquals(null, b.read())
    }
    @Test fun i_refusesWhatIsNotOnTheList() {
        js("window.__x='';const d=window.__jarvis.done;window.__jarvis.done=(i,ok,v)=>i===99999?void(window.__x=ok+' '+v):d(i,ok,v);JarvisNative.call(99999,'exec',JSON.stringify({cmd:'id'}))"); until("a refusal") { js("window.__x").contains("false Not allowed: exec") }
        js("window.__x='';JarvisNative.call(99999,'openUrl',JSON.stringify({url:'file:///data/data/x'}))"); until("a refusal") { js("window.__x").contains("false Only secure") }
        js("window.__f='';fetch('https://example.com/').then(()=>window.__f='reached',()=>window.__f='blocked')"); until("the fetch") { js("window.__f") != "\"\"" }; assertEquals("\"blocked\"", js("window.__f"))
        js("location.href='https://example.com/'"); Thread.sleep(2500); assertEquals("\"${MainActivity.HOME}\"", js("location.href"))
        assertTrue(ask("take a screenshot").contains("Press power and volume down")); assertTrue(ask("lock my phone").contains("power button"))
    }
    @Test fun j_rejectsAWrongKeyAndSavesNothing() {
        js("window.__k='';window.jarvis.setAiKey('sk-ant-api03-this-is-not-a-real-key-000000').then(r=>window.__k=r.ok+' '+r.message)"); until("an answer", 40) { js("window.__k") != "\"\"" }
        note("key: ${js("window.__k")}"); assertTrue(js("window.__k").startsWith("\"false")); assertTrue(js("window.__k").contains("rejected") || js("window.__k").contains("couldn't reach")); assertEquals(null, KeyVault(ctx).read())
    }
    @Test fun k_keepsAKeyEncrypted() {
        val v = KeyVault(ctx); try { v.save("sk-ant-test-only"); assertEquals("sk-ant-test-only", KeyVault(ctx).read()); assertFalse(File(ctx.dataDir, "shared_prefs/vault.xml").readText().contains("test-only")) } finally { v.save(null) }
    }
    @Test fun l_speaks() { val r = arrayOfNulls<String>(1); val s = Speaker(ctx, { _, on -> r[0] = on.toString() }) { }; val n = s.voices().size; note("voices: $n"); assumeTrue("no voice on this system image", n > 0); s.say(7, "At your service.", 1f, ""); until("speech to start") { r[0] == "true" }; until("speech to end") { r[0] == "false" }; s.close() }
    private fun recording() = audio.activeRecordingConfigurations.map { "${it.clientAudioSessionId}/${it.clientAudioSource}" }.toSet()
    /** Android is told to act hot, or to save battery. JARVIS has to do less, and stop the camera when it gets serious. */
    @Test fun n_goesEasyOnAHotOrEmptyPhone() {
        fun camera() = js("document.querySelector('.sensor').textContent")
        js("window.jarvis.saveSettings({camera:{allowed:true}}).then(()=>[...document.querySelectorAll('.dock button')].find(b=>/holo/i.test(b.textContent)).click());1"); until("the camera", 60) { camera() == "\"Camera on\"" }
        try {
            sh("cmd thermalservice override-status 2"); Thread.sleep(6000); assertEquals("\"Camera on\"", camera())
            sh("cmd thermalservice override-status 3"); until("the camera to stop because of the heat", 15) { camera() == "\"Camera off\"" }; note("care: camera stopped when hot; ${js("document.querySelector('.caption')?.innerText")}")
            assertFalse("the screen may switch off", awake()); assertTrue(ask("turn on the camera").contains("too hot"))
        } finally { sh("cmd thermalservice reset") }
        until("the camera to be allowed again", 20) { ask("turn on the camera").let { "Camera on" in it || "already" in it } || camera() == "\"Camera on\"" }; until("the screen to stay on") { awake() }
        js("window.jarvis.saveSettings({camera:{allowed:true},care:{restMin:0.1}})"); until("the camera to rest", 25) { camera() == "\"Camera off\"" }; assertFalse("the screen may switch off", awake()); note("care: rested when unused"); js("window.jarvis.saveSettings({care:{restMin:5}})")
    }
    private fun awake(): Boolean { var r = false; val l = CountDownLatch(1); activity.runOnUiThread { r = activity.window.attributes.flags and android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON != 0; l.countDown() }; l.await(5, TimeUnit.SECONDS); return r }
    @Test fun m_stopsWhenPutAway() {
        val others = recording() // the phone's own "Hey Google" listener, for example
        js("[...document.querySelectorAll('.sensor')][1].click()"); until("the microphone", 30) { js("[...document.querySelectorAll('.sensor')][1].textContent") == "\"Microphone on\"" }
        until("Android to report recording") { (recording() - others).isNotEmpty() }; val mine = recording() - others; note("recording: others $others, JARVIS $mine")
        sh("input keyevent KEYCODE_HOME"); val gone = SystemClock.elapsedRealtime(); try { until("the recording to end", 3) { (recording() intersect mine).isEmpty() } } catch (e: AssertionError) { note("still recording: ${recording()}\n" + sh("dumpsys audio").lines().filter { "session" in it && "rec" in it }.takeLast(20).joinToString("\n")); throw e }; note("recording ended after ${SystemClock.elapsedRealtime() - gone} ms, left: ${recording()}")
        assertEquals("\"Microphone off\"", js("[...document.querySelectorAll('.sensor')][1].textContent")); Thread.sleep(3000); assertTrue("recording came back", (recording() intersect mine).isEmpty())
        sh("am start -n ${ctx.packageName}/.MainActivity"); until("the microphone to resume", 30) { js("[...document.querySelectorAll('.sensor')][1].textContent") == "\"Microphone on\"" }
    }
}
