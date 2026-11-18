package com.mxclone.player.audio

import android.content.Context
import com.mxclone.player.data.AppPreferences

/**
 * Shared in-process bridge holding the active C++17 NDK + Oboe DSP engine and state.
 * PlaybackService's AudioProcessor, PlayerActivity's sheet, and AudioStudioActivity
 * stay synchronized through this single lock-free C++ pipeline.
 */
object DspEngineHolder {
    val engine: NativeDspEngine by lazy { NativeDspEngine() }

    @Volatile
    private var cachedState: DspEngineState? = null

    fun getState(context: Context): DspEngineState {
        val current = cachedState
        if (current != null) return current
        val loaded = AppPreferences.getDspEngineState(context)
        cachedState = loaded
        engine.applyConfig(loaded)
        return loaded
    }

    fun updateState(context: Context, state: DspEngineState, persist: Boolean = true): DspEngineState {
        cachedState = state
        engine.applyConfig(state)
        if (persist) {
            AppPreferences.saveDspEngineState(context, state)
        }
        return state
    }

    fun applyProfile(context: Context, profileId: Int): DspEngineState {
        val updated = getState(context).applyProfilePreset(profileId)
        return updateState(context, updated, persist = true)
    }

    fun updateDetectedOutput(context: Context, isSpeakers: Boolean): DspEngineState {
        val detected = if (isSpeakers) 2 else 1
        val current = getState(context)
        if (current.detectedOutput == detected) return current
        val updated = current.copy(detectedOutput = detected)
        cachedState = updated
        engine.applyConfig(updated)
        return updated
    }
}
