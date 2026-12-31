package ventures.orion.jarvis

import android.content.Context
import android.content.res.AssetManager
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import java.io.File
import java.util.Locale

/**
 * Offline speech, the same logic as src/speech/worker.ts. Used from one thread only.
 * Sound is held in memory. Speech that is not addressed to JARVIS is discarded without being transcribed.
 */
class SpeechEngine(private val context: Context, private val appNames: () -> List<String> = { emptyList() }, private var out: (Event) -> Unit) {
    sealed interface Event
    data object Wake : Event
    data class Active(val on: Boolean) : Event
    data class Listening(val on: Boolean) : Event
    data class Text(val text: String) : Event

    private var kws: KeywordSpotter? = null
    private var ks: OnlineStream? = null
    private var vad: Vad? = null
    private var asr: OfflineRecognizer? = null
    private var n = 0L
    private var wakeAt = NEVER
    private var armedUntil = -1L
    private var armed = false
    private var speakingSince = -1L
    private var spokeUntil = -1L
    private var active = false
    private var barge = false
    private var rest = FloatArray(0)
    private var expected = ""

    fun start(sensitivity: Float) {
        // Keyword strength is read from a file, and a model opened from a file can't be mixed with one from the app package.
        val dir = File(context.filesDir, "kws").apply { mkdirs() }
        for (name in context.assets.list("kws")!!) {
            val f = File(dir, name)
            val size = context.assets.openFd2("kws/$name")
            if (f.length() != size) context.assets.open("kws/$name").use { i -> f.outputStream().use { i.copyTo(it) } }
        }
        val s = sensitivity.coerceIn(0f, 1f)
        val boost = String.format(Locale.ROOT, "%.2f", 1.5 + 1.9 * s)
        val threshold = String.format(Locale.ROOT, "%.3f", maxOf(0.03, 0.3 - 0.31 * s))
        val words = File(dir, "keywords.txt")
        words.writeText(listOf("▁JA R VI S", "▁JA R V IS", "▁JE R VI S", "▁JE R V IS").joinToString("") { "$it :$boost #$threshold @JARVIS\n" })
        fun model(p: String) = File(dir, dir.list()!!.first { it.startsWith(p) && it.endsWith(".onnx") }).path
        ks?.release(); kws?.release()
        kws = KeywordSpotter(
            null,
            KeywordSpotterConfig(
                featConfig = FeatureConfig(RATE, 80),
                modelConfig = OnlineModelConfig(transducer = OnlineTransducerModelConfig(model("encoder"), model("decoder"), model("joiner")), tokens = File(dir, "tokens.txt").path, numThreads = 1),
                keywordsFile = words.path,
            ),
        )
        ks = kws!!.createStream()
        if (asr != null) return
        vad = Vad(context.assets, VadModelConfig(SileroVadModelConfig("silero_vad.onnx", 0.45f, 0.5f, 0.12f, WINDOW, 14f), sampleRate = RATE, numThreads = 1))
        asr = OfflineRecognizer(
            context.assets,
            OfflineRecognizerConfig(
                featConfig = FeatureConfig(RATE, 80),
                modelConfig = OfflineModelConfig(
                    transducer = OfflineTransducerModelConfig(asset("encoder"), asset("decoder"), asset("joiner")),
                    tokens = "asr/tokens.txt",
                    modelingUnit = "bpe",
                    bpeVocab = "asr/bpe.vocab",
                    numThreads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4),
                ),
                // Words JARVIS expects are easier to hear. They are a nudge, not a list of what can be said.
                decodingMethod = "modified_beam_search",
                hotwordsFile = "hotwords.txt",
                hotwordsScore = 1.5f,
            ),
        )
        expected = expect(appNames())
        check()
    }

    /** Loading is not proof of working: a recorded "Jarvis, increase the volume" goes through the whole chain before it is reported ready. */
    private fun check() {
        val b = context.assets.open("check.wav").use { it.readBytes() }
        val s = pcm(b.copyOfRange(44, b.size)).let { it.copyOf(it.size + RATE) }
        val real = out
        val got = mutableListOf<Event>()
        out = { got += it }
        try { s.toList().chunked(WINDOW).forEach { audio(it.toFloatArray()) } } finally { out = real }
        reset(); active = false; n = 0; kws!!.reset(ks!!)
        if (Wake !in got || got.none { it is Text && it.text.contains("volume", true) }) throw IllegalStateException("The speech models loaded but did not understand the test recording")
    }

    /** Accept speech without the wake word for a while. Time is counted in samples. */
    fun listen(ms: Long) {
        armedUntil = maxOf(armedUntil, n + ms * RATE / 1000)
        if (ms > 0 && !armed) { armed = true; out(Listening(true)) }
    }

    /**
     * While JARVIS talks, its own voice reaches the microphone. Only the wake word can interrupt it, unless the conversation is open:
     * then everything is recognised, and JARVIS takes its own words out. Never while it waits for an approval, which it could otherwise give itself.
     */
    fun speaking(on: Boolean, barge: Boolean = false) {
        if (on) { this.barge = barge && armed; if (speakingSince < 0) speakingSince = n; return }
        if (speakingSince < 0) return
        spokeUntil = n + RATE / 4
        if (armed) armedUntil = maxOf(armedUntil, n + 6L * RATE)
        speakingSince = -1
    }

    /** Gives back a few hundred megabytes. The engine can't be used afterwards. */
    fun close() {
        ks?.release(); kws?.release(); vad?.release(); asr?.release()
        ks = null; kws = null; vad = null; asr = null
    }

    fun reset() {
        vad?.reset(); armedUntil = -1; wakeAt = NEVER; rest = FloatArray(0)
        if (armed) { armed = false; out(Listening(false)) }
    }

    fun audio(s: FloatArray) {
        val vad = vad ?: return
        val kws = kws ?: return
        val ks = ks ?: return
        if (asr == null) return
        val buf = rest + s
        var i = 0
        while (i + WINDOW <= buf.size) {
            val w = buf.copyOfRange(i, i + WINDOW)
            i += WINDOW; n += WINDOW
            vad.acceptWaveform(w)
            val now = vad.isSpeechDetected()
            if (now != active) { active = now; out(Active(now)) }
            ks.acceptWaveform(w, RATE)
            while (kws.isReady(ks)) {
                kws.decode(ks)
                if (kws.getResult(ks).keyword.isEmpty()) continue
                kws.reset(ks)
                if (n - wakeAt > RATE) out(Wake)
                wakeAt = n; speakingSince = -1; listen(9000)
            }
            while (!vad.empty()) { val seg = vad.front().samples; vad.pop(); segment(seg) }
            if (armed && !active && n > armedUntil && speakingSince < 0) { armed = false; out(Listening(false)) }
        }
        rest = buf.copyOfRange(i, buf.size)
    }

    private fun segment(samples: FloatArray) {
        val start = n - samples.size - RATE / 2 // released after the closing silence
        val wake = wakeAt >= start - RATE * 3 / 10
        val ownVoice = (speakingSince >= 0 && start + samples.size > speakingSince) || start < spokeUntil - RATE / 4
        if (!wake && !(barge && armed && ownVoice) && (ownVoice || !armed || start > armedUntil)) return // not for us: never transcribed
        val padded = FloatArray(samples.size + RATE * 4 / 10)
        samples.copyInto(padded, RATE / 5)
        val asr = asr!!
        val stream = if (expected.isEmpty()) asr.createStream() else asr.createStream(expected)
        val text = try { stream.acceptWaveform(padded, RATE); asr.decode(stream); asr.getResult(stream).text.trim().lowercase(Locale.ROOT) } finally { stream.release() }
        if (text.any { it.isLetterOrDigit() }) out(Text(text))
    }

    private fun asset(start: String) = "asr/" + context.assets.list("asr")!!.first { it.startsWith(start) && it.endsWith(".onnx") }

    private fun AssetManager.openFd2(path: String): Long = open(path).use { i -> var t = 0L; val b = ByteArray(1 shl 16); while (true) { val r = i.read(b); if (r < 0) break; t += r }; t }

    companion object {
        const val RATE = 16000
        const val WINDOW = 512
        private const val NEVER = -1_000_000_000_000L
        /** The model spells with capital letters only, so names in other scripts and digits are left out. */
        fun expect(names: List<String>) = names.map { n -> n.uppercase(Locale.ROOT).replace(Regex("[^A-Z' ]+"), " ").replace(Regex(" +"), " ").trim() }.filter { it.length in 3..30 }.distinct().take(150).joinToString("/")
        fun pcm(b: ByteArray) = FloatArray(b.size / 2) { ((b[it * 2].toInt() and 0xff) or (b[it * 2 + 1].toInt() shl 8)) / 32768f }
    }
}
