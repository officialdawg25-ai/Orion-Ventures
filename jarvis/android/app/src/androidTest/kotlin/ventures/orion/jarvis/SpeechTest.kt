package ventures.orion.jarvis

import android.os.Debug
import android.os.SystemClock
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The speech part alone, on Android, with the models that are in the app: many voices, then a long session. */
class SpeechTest {
    private val ins = InstrumentationRegistry.getInstrumentation()
    private val heard = mutableListOf<String>()
    private fun note(s: String) { Log.i("JarvisTest", s) }
    private fun words(s: String) = s.lowercase().replace(Regex("[^a-z ]"), "").split(" ").filter { it.isNotEmpty() }
    private fun said() = ins.context.assets.open("said/said.txt").bufferedReader().readLines().filter { it.isNotBlank() }.map { it.split("\t") }.map { (f, t) -> ins.context.assets.open("said/$f").use { it.readBytes() }.let { SpeechEngine.pcm(it.copyOfRange(44, it.size)) } to t }
    private fun hear(e: SpeechEngine, s: FloatArray): String {
        heard.clear(); e.listen(20000)
        val all = FloatArray(4800) + s + FloatArray(16000)
        for (i in all.indices step 1600) e.audio(all.copyOfRange(i, minOf(i + 1600, all.size)))
        e.reset(); return heard.joinToString(" ")
    }

    @Test fun understandsDifferentVoicesAndLasts() {
        val t0 = SystemClock.elapsedRealtime()
        val e = SpeechEngine(ins.targetContext, { listOf("WhatsApp", "YouTube", "Gmail", "TikTok", "Яндекс", "2048", "Google Maps") }) { if (it is SpeechEngine.Text) heard += it.text }
        e.start(0.5f); note("speech: loaded in ${SystemClock.elapsedRealtime() - t0} ms")
        val list = said(); var right = 0; var total = 0; val times = mutableListOf<Long>()
        for ((s, t) in list) {
            val a = SystemClock.elapsedRealtime(); val h = hear(e, s); times += SystemClock.elapsedRealtime() - a
            val w = words(t); val got = words(h); val hits = w.count { it in got }; right += hits; total += w.size
            note("speech: \"$t\" -> \"$h\""); assertEquals("only small letters", h.lowercase(), h)
        }
        note("speech: $right of $total words, ${times.sorted()[times.size / 2]} ms for a command in the middle")
        assertTrue("$right of $total words", right >= total * 0.8)
        // Hundreds of commands: memory has to settle, and the last answer has to be as good as the first.
        System.gc(); val before = Debug.getNativeHeapAllocatedSize() / 1048576; val end = SystemClock.elapsedRealtime() + 90_000; var n = 0
        val first = hear(e, list[0].first); while (SystemClock.elapsedRealtime() < end) { hear(e, list[n++ % list.size].first) }
        val after = Debug.getNativeHeapAllocatedSize() / 1048576; note("speech: $n more commands, native memory $before -> $after MB")
        assertEquals(first, hear(e, list[0].first)); assertTrue("memory grew from $before to $after MB", after - before < 40)
    }
}
