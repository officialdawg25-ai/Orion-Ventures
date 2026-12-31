package ventures.orion.jarvis

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Holds the Claude API key and the Orion sign-in, encrypted with a key that never leaves the phone's Android Keystore. The page can set or remove the API key, but never read it. */
class KeyVault(context: Context, private val slot: String = "k") {
    private val prefs = context.getSharedPreferences("vault", Context.MODE_PRIVATE)
    private fun master(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as SecretKey?)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
            generateKey()
        }
    }
    fun save(v: String?) {
        if (v == null) { prefs.edit(commit = true) { remove(slot) }; return }
        val c = Cipher.getInstance(MODE).apply { init(Cipher.ENCRYPT_MODE, master()) }
        val sealed = c.iv + c.doFinal(v.toByteArray())
        prefs.edit(commit = true) { putString(slot, Base64.encodeToString(sealed, Base64.NO_WRAP)) }
    }
    fun read(): String? = try {
        prefs.getString(slot, null)?.let { t ->
            val b = Base64.decode(t, Base64.NO_WRAP)
            val c = Cipher.getInstance(MODE).apply { init(Cipher.DECRYPT_MODE, master(), GCMParameterSpec(128, b, 0, 12)) }
            String(c.doFinal(b, 12, b.size - 12))
        }
    } catch (_: java.security.GeneralSecurityException) { null } // the phone's keystore was reset: ask for the key again
    private companion object { const val ALIAS = "jarvis"; const val MODE = "AES/GCM/NoPadding" }
}
