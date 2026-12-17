package com.mxclone.player.data

import android.content.Intent
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale

/**
 * Cryptographic per-process launch guard for exported PlayerActivity intents.
 * Privileged internal flags (Movie playback metadata, custom HTTP headers, ClearKey keys,
 * and active session resume) are only honored when accompanied by this runtime token.
 */
object InternalIntentGuard {
    const val EXTRA_INTERNAL_LAUNCH_TOKEN = "mx_internal_launch_token"

    private val processTokenBytes: ByteArray = ByteArray(32).also { SecureRandom().nextBytes(it) }
    private val processTokenHex: String = buildString(processTokenBytes.size * 2) {
        for (b in processTokenBytes) {
            append(String.format(Locale.US, "%02x", b.toInt() and 0xff))
        }
    }

    fun stamp(intent: Intent): Intent {
        intent.putExtra(EXTRA_INTERNAL_LAUNCH_TOKEN, processTokenHex)
        return intent
    }

    fun verify(intent: Intent?): Boolean {
        val candidate = intent?.getStringExtra(EXTRA_INTERNAL_LAUNCH_TOKEN) ?: return false
        if (candidate.length != processTokenHex.length) return false
        return MessageDigest.isEqual(
            candidate.toByteArray(Charsets.US_ASCII),
            processTokenHex.toByteArray(Charsets.US_ASCII)
        )
    }
}
