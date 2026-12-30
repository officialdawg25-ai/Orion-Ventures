package ventures.orion.jarvis

import android.app.ActivityManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Debug
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.provider.AlarmClock
import android.provider.Settings
import android.view.KeyEvent
import androidx.core.net.toUri
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

/** Everything JARVIS can do to the phone. Reads come from Android itself, never from what was last asked for. */
class PhoneControl(private val c: Context, private val open: (Intent) -> Unit) {
    private val audio = c.getSystemService(AudioManager::class.java)
    private val cameras = c.getSystemService(CameraManager::class.java)
    private val torchId: String? = try { cameras.cameraIdList.firstOrNull { cameras.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true } } catch (_: Exception) { null }
    @Volatile private var torch = false
    private val watch = object : CameraManager.TorchCallback() { override fun onTorchModeChanged(id: String, on: Boolean) { if (id == torchId) torch = on } }
    init { if (torchId != null) cameras.registerTorchCallback(watch, Handler(Looper.getMainLooper())) }
    fun close() { if (torchId != null) cameras.unregisterTorchCallback(watch) }

    private fun o(vararg p: Pair<String, Any?>) = JSONObject().apply { for ((k, v) in p) put(k, v ?: JSONObject.NULL) }
    private val music = AudioManager.STREAM_MUSIC
    fun getVolume(): JSONObject { val max = audio.getStreamMaxVolume(music); return o("level" to (audio.getStreamVolume(music) * 100.0 / max).roundToInt(), "muted" to audio.isStreamMute(music), "steps" to max) }
    fun setVolume(level: Double) = audio.setStreamVolume(music, (level.coerceIn(0.0, 100.0) / 100 * audio.getStreamMaxVolume(music)).roundToInt(), AudioManager.FLAG_SHOW_UI)
    fun setMuted(m: Boolean) = audio.adjustStreamVolume(music, if (m) AudioManager.ADJUST_MUTE else AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI)

    fun getBrightness() = o("level" to (Settings.System.getInt(c.contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128) * 100.0 / 255).roundToInt().coerceIn(0, 100), "auto" to (Settings.System.getInt(c.contentResolver, Settings.System.SCREEN_BRIGHTNESS_MODE, 0) == 1), "allowed" to Settings.System.canWrite(c))
    fun setBrightness(level: Double) {
        Settings.System.putInt(c.contentResolver, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
        Settings.System.putInt(c.contentResolver, Settings.System.SCREEN_BRIGHTNESS, (level.coerceIn(1.0, 100.0) / 100 * 255).roundToInt())
    }
    fun askBrightness() = open(Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, "package:${c.packageName}".toUri()))

    fun getTorch() = o("available" to (torchId != null), "on" to torch)
    fun setTorch(on: Boolean) = cameras.setTorchMode(checkNotNull(torchId) { "No flashlight" }, on)

    fun apps(): JSONArray {
        val found = c.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        return JSONArray(found.filter { it.activityInfo.packageName != c.packageName }.distinctBy { it.activityInfo.packageName }.map { it.activityInfo.packageName to it.loadLabel(c.packageManager).toString() }.sortedBy { it.second.lowercase() }.map { o("id" to it.first, "name" to it.second) })
    }
    fun launch(id: String) = open(checkNotNull(c.packageManager.getLaunchIntentForPackage(id)) { "That app can't be opened" }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    fun openUrl(url: String) {
        val u = url.toUri(); require(u.scheme == "https" && !u.host.isNullOrEmpty()) { "Only secure web addresses can be opened" }
        needs(Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE), "No web browser is installed")
    }
    fun playing() = audio.isMusicActive
    fun media(action: String) {
        val key = when (action) { "play_pause" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE; "next" -> KeyEvent.KEYCODE_MEDIA_NEXT; "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS; "stop" -> KeyEvent.KEYCODE_MEDIA_STOP; else -> throw IllegalArgumentException("Unknown media action") }
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, key)); audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, key))
    }
    private fun needs(i: Intent, missing: String) = try { open(i) } catch (_: ActivityNotFoundException) { throw IllegalStateException(missing) }
    fun timer(seconds: Int) = needs(Intent(AlarmClock.ACTION_SET_TIMER).putExtra(AlarmClock.EXTRA_LENGTH, seconds).putExtra(AlarmClock.EXTRA_MESSAGE, "JARVIS").putExtra(AlarmClock.EXTRA_SKIP_UI, true), "this phone has no clock app that takes timers")
    fun alarm(hour: Int, minute: Int) = needs(Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, hour).putExtra(AlarmClock.EXTRA_MINUTES, minute).putExtra(AlarmClock.EXTRA_MESSAGE, "JARVIS").putExtra(AlarmClock.EXTRA_SKIP_UI, true), "this phone has no clock app that takes alarms")
    fun settings(page: String) = needs(Intent(checkNotNull(PAGES[page]) { "Unknown settings page" }), "this phone has no page for that setting")

    private var memory = 0L
    private var memoryAt = -60_000L
    /** Counting memory page by page is slow work for the phone, so once a minute is enough. */
    private fun ownMemory(): Long { val t = SystemClock.elapsedRealtime(); if (t - memoryAt >= 60_000) { memoryAt = t; memory = Debug.getPss() / 1024 }; return memory }
    /** Android's own judgement of how hot the phone is, 0 to 6. Before Android 10 only the battery's temperature is known. */
    private fun heat(): Int {
        if (Build.VERSION.SDK_INT >= 29) return c.getSystemService(PowerManager::class.java).currentThermalStatus
        val t = (c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0) / 10
        return if (t >= 46) 3 else if (t >= 42) 2 else 0
    }

    fun stats(): JSONObject {
        val gb = 1024.0 * 1024 * 1024; fun r(x: Double) = (x * 10).roundToInt() / 10.0
        val mem = ActivityManager.MemoryInfo().also { c.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }
        val fs = StatFs(Environment.getDataDirectory().path)
        val b = c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = b?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1; val scale = b?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100; val status = b?.getIntExtra(BatteryManager.EXTRA_STATUS, 0); val temp = b?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0
        val net = c.getSystemService(ConnectivityManager::class.java); val caps = net.getNetworkCapabilities(net.activeNetwork)
        val kind = when { caps == null -> null; caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"; caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "mobile data"; caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "cable"; else -> "network" }
        return o(
            "at" to System.currentTimeMillis(), "cpuPct" to null, "cores" to Runtime.getRuntime().availableProcessors(),
            "memUsedGB" to r((mem.totalMem - mem.availMem) / gb), "memTotalGB" to r(mem.totalMem / gb), "memPct" to r((mem.totalMem - mem.availMem) * 100.0 / mem.totalMem),
            "disk" to o("path" to "/data", "freeGB" to r(fs.availableBytes / gb), "totalGB" to r(fs.totalBytes / gb), "usedPct" to r(100 - fs.availableBytes * 100.0 / fs.totalBytes)),
            "network" to o("connected" to (caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true), "interfaces" to JSONArray(listOfNotNull(kind))),
            "uptimeH" to r(SystemClock.elapsedRealtime() / 3.6e6),
            "power" to o("battery" to if (level < 0) null else o("percent" to level * 100 / scale, "charging" to (status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL)), "tempC" to if (temp > 0) temp / 10.0 else null),
            "selfMemMB" to ownMemory(), "selfCpuPct" to 0,
            "care" to o("heat" to heat(), "saver" to c.getSystemService(PowerManager::class.java).isPowerSaveMode, "battery" to if (level < 0) null else level * 100 / scale, "charging" to ((b?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0)),
        )
    }
    private companion object {
        val PAGES = mapOf(
            "all" to Settings.ACTION_SETTINGS, "wifi" to Settings.ACTION_WIFI_SETTINGS, "bluetooth" to Settings.ACTION_BLUETOOTH_SETTINGS, "sound" to Settings.ACTION_SOUND_SETTINGS, "display" to Settings.ACTION_DISPLAY_SETTINGS, "battery" to Intent.ACTION_POWER_USAGE_SUMMARY,
            "location" to Settings.ACTION_LOCATION_SOURCE_SETTINGS, "airplane" to Settings.ACTION_AIRPLANE_MODE_SETTINGS, "data" to Settings.ACTION_DATA_ROAMING_SETTINGS, "storage" to Settings.ACTION_INTERNAL_STORAGE_SETTINGS, "security" to Settings.ACTION_SECURITY_SETTINGS, "apps" to Settings.ACTION_APPLICATION_SETTINGS, "date" to Settings.ACTION_DATE_SETTINGS, "language" to Settings.ACTION_LOCALE_SETTINGS,
        )
    }
}
