package ventures.orion.jarvis

import android.content.Context
import android.media.AudioAttributes
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Spoken replies with a voice stored on the phone. */
class Speaker(context: Context, private val on: (Int, Boolean) -> Unit, private val word: (Int) -> Unit) {
    private val started = CountDownLatch(1)
    @Volatile private var ok = false
    private val tts = TextToSpeech(context) { ok = it == TextToSpeech.SUCCESS; started.countDown() }
    fun voices(): List<Voice> {
        started.await(8, TimeUnit.SECONDS)
        if (!ok) return emptyList()
        val all = try { tts.voices.orEmpty() } catch (_: RuntimeException) { emptySet() } // some engines throw here
        return all.filter { it.locale.language == "en" && !it.isNetworkConnectionRequired && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty() }.sortedBy { it.name }
    }
    fun say(id: Int, text: String, rate: Float, name: String) {
        val v = voices()
        check(ok) { "This phone has no speech voice" }
        val pick = v.find { it.name == name } ?: v.find { it.locale == Locale.UK && Regex("rjs|gbd|gbb").containsMatchIn(it.name) } ?: v.find { it.locale == Locale.UK } ?: v.firstOrNull()
        if (pick != null) tts.voice = pick else tts.language = Locale.UK
        tts.setSpeechRate(rate)
        tts.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(u: String) = on(u.toInt(), true)
            override fun onRangeStart(u: String, start: Int, end: Int, frame: Int) = word(u.toInt())
            override fun onDone(u: String) = on(u.toInt(), false)
            @Deprecated("Required by the interface") override fun onError(u: String) = on(u.toInt(), false)
            override fun onError(u: String, code: Int) = on(u.toInt(), false)
            override fun onStop(u: String, interrupted: Boolean) = on(u.toInt(), false)
        })
        check(tts.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), id.toString()) == TextToSpeech.SUCCESS) { "The voice did not start" }
    }
    fun hush() { tts.stop() }
    fun close() { tts.shutdown() }
}
