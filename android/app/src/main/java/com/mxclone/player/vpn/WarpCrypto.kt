package com.mxclone.player.vpn

import android.util.Base64
import java.math.BigInteger
import java.security.SecureRandom

data class WarpKeyPair(
    val privateKeyBase64: String,
    val publicKeyBase64: String
)

/**
 * Pure Kotlin RFC 7748 X25519 key generator for WireGuard / Cloudflare WARP.
 * Compatible with Android 6.0 (API 23) through Android 15 (API 35) without extra crypto SDKs.
 */
object WarpCrypto {

    private val P: BigInteger = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19))
    private val P_MINUS_2: BigInteger = P.subtract(BigInteger.valueOf(2))
    private val A24: BigInteger = BigInteger.valueOf(121665)
    private val BASE_POINT_U: BigInteger = BigInteger.valueOf(9)

    fun generateKeyPair(): WarpKeyPair {
        val random = SecureRandom()
        val priv = ByteArray(32)
        random.nextBytes(priv)
        clampPrivateKey(priv)
        val pub = publicKeyFromPrivate(priv)
        return WarpKeyPair(
            privateKeyBase64 = Base64.encodeToString(priv, Base64.NO_WRAP),
            publicKeyBase64 = Base64.encodeToString(pub, Base64.NO_WRAP)
        )
    }

    fun clampPrivateKey(key: ByteArray) {
        if (key.size < 32) return
        key[0] = (key[0].toInt() and 248).toByte()
        key[31] = ((key[31].toInt() and 127) or 64).toByte()
    }

    fun publicKeyFromPrivate(privateKeyBytes: ByteArray): ByteArray {
        val clamped = privateKeyBytes.copyOf(32)
        clampPrivateKey(clamped)
        val k = littleEndianToBigInt(clamped)
        val x1 = BASE_POINT_U
        var x2 = BigInteger.ONE
        var z2 = BigInteger.ZERO
        var x3 = x1
        var z3 = BigInteger.ONE
        var swap = 0

        for (t in 254 downTo 0) {
            val kt = if (k.testBit(t)) 1 else 0
            swap = swap xor kt
            if (swap != 0) {
                val tx = x2; x2 = x3; x3 = tx
                val tz = z2; z2 = z3; z3 = tz
            }
            swap = kt

            val a = x2.add(z2).mod(P)
            val aa = a.multiply(a).mod(P)
            val b = x2.subtract(z2).mod(P)
            val bb = b.multiply(b).mod(P)
            val e = aa.subtract(bb).mod(P)
            val c = x3.add(z3).mod(P)
            val d = x3.subtract(z3).mod(P)
            val da = d.multiply(a).mod(P)
            val cb = c.multiply(b).mod(P)

            val daPlusCb = da.add(cb).mod(P)
            x3 = daPlusCb.multiply(daPlusCb).mod(P)

            val daMinusCb = da.subtract(cb).mod(P)
            z3 = x1.multiply(daMinusCb.multiply(daMinusCb).mod(P)).mod(P)

            x2 = aa.multiply(bb).mod(P)
            z2 = e.multiply(aa.add(A24.multiply(e)).mod(P)).mod(P)
        }

        if (swap != 0) {
            val tx = x2; x2 = x3; x3 = tx
            val tz = z2; z2 = z3; z3 = tz
        }

        val res = x2.multiply(z2.modPow(P_MINUS_2, P)).mod(P)
        return bigIntToLittleEndian32(res)
    }

    private fun littleEndianToBigInt(bytes: ByteArray): BigInteger {
        val be = ByteArray(bytes.size)
        for (i in bytes.indices) {
            be[i] = bytes[bytes.size - 1 - i]
        }
        return BigInteger(1, be)
    }

    private fun bigIntToLittleEndian32(value: BigInteger): ByteArray {
        val be = value.mod(P).toByteArray()
        val out = ByteArray(32)
        val count = minOf(32, be.size)
        for (i in 0 until count) {
            out[i] = be[be.size - 1 - i]
        }
        return out
    }
}
