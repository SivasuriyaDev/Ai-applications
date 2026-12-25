package com.mxstudio.player.data

import android.content.Context
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import kotlin.math.min

data class VaultLockoutState(
    val failedAttempts: Int = 0,
    val lockoutCount: Int = 0,
    val lockedUntilMs: Long = 0L
)

object VaultSecurity {
    private const val PREFS_NAME = "mx_vault_security"
    private const val KEY_PIN_HASH = "vault_pin_hash_v2"
    private const val KEY_FAILED_ATTEMPTS = "vault_failed_attempts"
    private const val KEY_LOCKOUT_COUNT = "vault_lockout_count"
    private const val KEY_LOCKED_UNTIL = "vault_locked_until"

    const val DEFAULT_VAULT_PIN = "1234"
    private const val PBKDF2_ITERATIONS = 50_000
    private const val MAX_ATTEMPTS_BEFORE_LOCKOUT = 5
    private const val BASE_LOCKOUT_MS = 30_000L
    private const val MAX_LOCKOUT_MS = 120_000L

    private val rng = SecureRandom()

    fun isValidPin(pin: String): Boolean = Regex("^\\d{4}$").matches(pin)

    private fun toHex(bytes: ByteArray): String =
        bytes.joinToString("") { "%02x".format(it) }

    private fun fromHex(hex: String): ByteArray {
        val clean = hex.trim()
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            out[i] = clean.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }

    private fun derivePbkdf2(pin: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(pin.toCharArray(), salt, PBKDF2_ITERATIONS, 256)
        val skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        return skf.generateSecret(spec).encoded
    }

    fun hashPin(pin: String): String {
        val salt = ByteArray(16)
        rng.nextBytes(salt)
        val digest = derivePbkdf2(pin, salt)
        return "v2p:${toHex(salt)}:${toHex(digest)}"
    }

    fun verifyPin(candidatePin: String, storedRecord: String): Boolean {
        if (!isValidPin(candidatePin) || storedRecord.isBlank()) return false
        val parts = storedRecord.split(':')
        if (parts.size != 3 || parts[0] != "v2p") return false
        val salt = runCatching { fromHex(parts[1]) }.getOrNull() ?: return false
        val expected = runCatching { fromHex(parts[2]) }.getOrNull() ?: return false
        val actual = derivePbkdf2(candidatePin, salt)
        return MessageDigest.isEqual(actual, expected)
    }

    fun loadOrInitPinHash(context: Context): Pair<String, Boolean> {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val existing = sp.getString(KEY_PIN_HASH, null)
        if (!existing.isNullOrBlank() && existing.startsWith("v2p:")) {
            val isDefault = verifyPin(DEFAULT_VAULT_PIN, existing)
            return existing to isDefault
        }
        val hash = hashPin(DEFAULT_VAULT_PIN)
        sp.edit().putString(KEY_PIN_HASH, hash).apply()
        return hash to true
    }

    fun saveNewPin(context: Context, newPin: String): Pair<String, Boolean> {
        val hash = hashPin(newPin)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putString(KEY_PIN_HASH, hash)
            .putInt(KEY_FAILED_ATTEMPTS, 0)
            .putInt(KEY_LOCKOUT_COUNT, 0)
            .putLong(KEY_LOCKED_UNTIL, 0L)
            .apply()
        return hash to (newPin == DEFAULT_VAULT_PIN)
    }

    fun readLockoutState(context: Context, nowMs: Long = System.currentTimeMillis()): VaultLockoutState {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val failed = sp.getInt(KEY_FAILED_ATTEMPTS, 0)
        val count = sp.getInt(KEY_LOCKOUT_COUNT, 0)
        val lockedUntil = sp.getLong(KEY_LOCKED_UNTIL, 0L)
        if (lockedUntil in 1..nowMs) {
            sp.edit().putInt(KEY_FAILED_ATTEMPTS, 0).putLong(KEY_LOCKED_UNTIL, 0L).apply()
            return VaultLockoutState(failedAttempts = 0, lockoutCount = count, lockedUntilMs = 0L)
        }
        return VaultLockoutState(failedAttempts = failed, lockoutCount = count, lockedUntilMs = lockedUntil)
    }

    fun recordFailedAttempt(context: Context, nowMs: Long = System.currentTimeMillis()): Triple<VaultLockoutState, Int, Boolean> {
        val prev = readLockoutState(context, nowMs)
        val attempts = prev.failedAttempts + 1
        var count = prev.lockoutCount
        var lockedUntil = prev.lockedUntilMs
        var lockedNow = false

        if (attempts >= MAX_ATTEMPTS_BEFORE_LOCKOUT) {
            count += 1
            val mult = 1L shl min(4, count - 1)
            val penalty = min(MAX_LOCKOUT_MS, BASE_LOCKOUT_MS * mult)
            lockedUntil = nowMs + penalty
            lockedNow = true
        }

        val next = VaultLockoutState(
            failedAttempts = if (lockedNow) 0 else attempts,
            lockoutCount = count,
            lockedUntilMs = lockedUntil
        )
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putInt(KEY_FAILED_ATTEMPTS, next.failedAttempts)
            .putInt(KEY_LOCKOUT_COUNT, next.lockoutCount)
            .putLong(KEY_LOCKED_UNTIL, next.lockedUntilMs)
            .apply()

        val remaining = if (lockedNow) 0 else maxOf(0, MAX_ATTEMPTS_BEFORE_LOCKOUT - attempts)
        return Triple(next, remaining, lockedNow)
    }

    fun clearLockout(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putInt(KEY_FAILED_ATTEMPTS, 0)
            .putInt(KEY_LOCKOUT_COUNT, 0)
            .putLong(KEY_LOCKED_UNTIL, 0L)
            .apply()
    }
}
