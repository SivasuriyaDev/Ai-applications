#include "../dsp/DspCommon.h"
#include "../dsp/DspPipeline.h"
#include "../oboe/OboeAudioEngine.h"

#include <jni.h>
#include <algorithm>
#include <cstdint>
#include <memory>
#include <vector>

namespace {

struct EngineContext {
    mx_dsp::DspPipeline playbackPipeline;
    mx_dsp::OboeAudioEngine oboeEngine;
};

EngineContext* fromHandle(jlong handle) {
    return reinterpret_cast<EngineContext*>(static_cast<intptr_t>(handle));
}

} // namespace

extern "C" {

JNIEXPORT jlong JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeCreateEngine(JNIEnv* /*env*/, jobject /*thiz*/) {
    auto* ctx = new EngineContext();
    ctx->playbackPipeline.prepare(48000.0f, 2);
    return static_cast<jlong>(reinterpret_cast<intptr_t>(ctx));
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeDestroyEngine(JNIEnv* /*env*/, jobject /*thiz*/, jlong handle) {
    EngineContext* ctx = fromHandle(handle);
    if (ctx) {
        ctx->oboeEngine.stop();
        delete ctx;
    }
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativePrepare(
    JNIEnv* /*env*/,
    jobject /*thiz*/,
    jlong handle,
    jfloat sampleRate,
    jint numChannels
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return;
    ctx->playbackPipeline.prepare(static_cast<float>(sampleRate), static_cast<int>(numChannels));
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeReset(JNIEnv* /*env*/, jobject /*thiz*/, jlong handle) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return;
    ctx->playbackPipeline.reset();
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeApplyConfig(
    JNIEnv* env,
    jobject /*thiz*/,
    jlong handle,
    jfloatArray scalars48,
    jfloatArray eqFreqs10,
    jfloatArray eqGains10,
    jfloatArray eqQ10,
    jintArray eqShapes10,
    jfloatArray hearingLeft10,
    jfloatArray hearingRight10,
    jintArray moduleOrder8
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return;

    mx_dsp::DspConfig cfg = ctx->playbackPipeline.getConfig();

    if (scalars48 && env->GetArrayLength(scalars48) >= 48) {
        jfloat s[48]{};
        env->GetFloatArrayRegion(scalars48, 0, 48, s);
        cfg.globalBypass = s[0] > 0.5f;
        cfg.profileId = static_cast<int>(s[1]);
        cfg.masterInputGainDb = s[2];
        cfg.masterOutputGainDb = s[3];
        cfg.volumeBoostPercent = static_cast<int>(s[4]);

        cfg.eqEnabled = s[5] > 0.5f;
        cfg.eqHpfEnabled = s[6] > 0.5f;
        cfg.eqHpfFreqHz = s[7];
        cfg.eqLpfEnabled = s[8] > 0.5f;
        cfg.eqLpfFreqHz = s[9];

        cfg.bassEnabled = s[10] > 0.5f;
        cfg.bassMode = static_cast<int>(s[11]);
        cfg.bassIntensity = s[12];
        cfg.bassFrequencyHz = s[13];
        cfg.bassHarmonics = s[14];
        cfg.bassSaturation = s[15];
        cfg.bassBlend = s[16];
        cfg.bassOutputGainDb = s[17];
        cfg.subBassLevel = s[18];

        cfg.tubeEnabled = s[19] > 0.5f;
        cfg.tubeMode = static_cast<int>(s[20]);
        cfg.tubeDrive = s[21];
        cfg.tubeBias = s[22];
        cfg.tubeHarmonicBlend = s[23];
        cfg.tubeInputGainDb = s[24];
        cfg.tubeOutputGainDb = s[25];

        cfg.spatialEnabled = s[26] > 0.5f;
        cfg.spatialMode = static_cast<int>(s[27]);
        cfg.outputTarget = static_cast<int>(s[28]);
        cfg.detectedOutput = static_cast<int>(s[29]);
        cfg.stereoWidth = s[30];
        cfg.centerImage = s[31];
        cfg.sideGain = s[32];
        cfg.phaseDecorrelation = s[33];
        cfg.spatialIntensity = s[34];
        cfg.heightAir = s[35];
        cfg.dialogClarity = s[36];

        cfg.reverbEnabled = s[37] > 0.5f;
        cfg.reverbPreset = static_cast<int>(s[38]);
        cfg.reverbRoomSize = s[39];
        cfg.reverbDecaySec = s[40];
        cfg.reverbDamping = s[41];
        cfg.reverbPreDelayMs = s[42];
        cfg.reverbWetLevel = s[43];
        cfg.reverbDryLevel = s[44];
        cfg.reverbWidth = s[45];

        cfg.hearingEnabled = s[46] > 0.5f;
        cfg.compressorEnabled = s[47] > 0.5f;
    }

    if (scalars48 && env->GetArrayLength(scalars48) >= 61) {
        jfloat s2[13]{};
        env->GetFloatArrayRegion(scalars48, 48, 13, s2);
        cfg.compressorMode = static_cast<int>(s2[0]);
        cfg.compressorRmsDetection = s2[1] > 0.5f;
        cfg.compThresholdDb = s2[2];
        cfg.compRatio = s2[3];
        cfg.compAttackMs = s2[4];
        cfg.compReleaseMs = s2[5];
        cfg.compKneeDb = s2[6];
        cfg.compMakeupDb = s2[7];
        cfg.limiterEnabled = s2[8] > 0.5f;
        cfg.limiterCeilingDb = s2[9];
        cfg.limiterReleaseMs = s2[10];
        cfg.limiterSoftClip = s2[11] > 0.5f;
    }

    if (scalars48 && env->GetArrayLength(scalars48) >= 62) {
        jfloat s3[2]{};
        env->GetFloatArrayRegion(scalars48, 60, 2, s3);
        cfg.adaptiveEnabled = s3[0] > 0.5f;
        cfg.adaptiveStrength = mx_dsp::clampFloat(s3[1], 0.0f, 1.0f);
    }

    if (scalars48 && env->GetArrayLength(scalars48) >= 64) {
        jfloat s4[2]{};
        env->GetFloatArrayRegion(scalars48, 62, 2, s4);
        cfg.theaterSubSeparation = mx_dsp::clampFloat(s4[0], 0.0f, 1.0f);
        cfg.instrumentClarity = mx_dsp::clampFloat(s4[1], 0.0f, 1.0f);
    }

    if (eqFreqs10 && env->GetArrayLength(eqFreqs10) >= mx_dsp::kNumEqBands) {
        env->GetFloatArrayRegion(eqFreqs10, 0, mx_dsp::kNumEqBands, cfg.eqFreqsHz.data());
    }
    if (eqGains10 && env->GetArrayLength(eqGains10) >= mx_dsp::kNumEqBands) {
        env->GetFloatArrayRegion(eqGains10, 0, mx_dsp::kNumEqBands, cfg.eqGainsDb.data());
    }
    if (eqQ10 && env->GetArrayLength(eqQ10) >= mx_dsp::kNumEqBands) {
        env->GetFloatArrayRegion(eqQ10, 0, mx_dsp::kNumEqBands, cfg.eqQ.data());
    }
    if (eqShapes10 && env->GetArrayLength(eqShapes10) >= mx_dsp::kNumEqBands) {
        jint shapes[mx_dsp::kNumEqBands]{};
        env->GetIntArrayRegion(eqShapes10, 0, mx_dsp::kNumEqBands, shapes);
        for (int i = 0; i < mx_dsp::kNumEqBands; ++i) {
            cfg.eqShapes[i] = static_cast<int>(shapes[i]);
        }
    }
    if (hearingLeft10 && env->GetArrayLength(hearingLeft10) >= mx_dsp::kNumEqBands) {
        env->GetFloatArrayRegion(hearingLeft10, 0, mx_dsp::kNumEqBands, cfg.hearingLeftDb.data());
    }
    if (hearingRight10 && env->GetArrayLength(hearingRight10) >= mx_dsp::kNumEqBands) {
        env->GetFloatArrayRegion(hearingRight10, 0, mx_dsp::kNumEqBands, cfg.hearingRightDb.data());
    }
    if (moduleOrder8 && env->GetArrayLength(moduleOrder8) >= mx_dsp::kNumModules) {
        jint order[mx_dsp::kNumModules]{};
        env->GetIntArrayRegion(moduleOrder8, 0, mx_dsp::kNumModules, order);
        for (int i = 0; i < mx_dsp::kNumModules; ++i) {
            cfg.moduleOrder[i] = static_cast<int>(order[i]);
        }
    }

    ctx->playbackPipeline.setConfig(cfg);
    ctx->oboeEngine.setConfig(cfg);
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeApplyProfile(
    JNIEnv* /*env*/,
    jobject /*thiz*/,
    jlong handle,
    jint profileId
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return;
    const mx_dsp::DspConfig current = ctx->playbackPipeline.getConfig();
    const mx_dsp::DspConfig profiled = mx_dsp::buildSoundProfileConfig(static_cast<int>(profileId), &current);
    ctx->playbackPipeline.setConfig(profiled);
    ctx->oboeEngine.setConfig(profiled);
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeProcessPcm16Direct(
    JNIEnv* env,
    jobject /*thiz*/,
    jlong handle,
    jobject directBuffer,
    jint byteOffset,
    jint numBytes,
    jint channels
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx || !directBuffer || numBytes <= 0 || channels <= 0) return;

    auto* basePtr = static_cast<uint8_t*>(env->GetDirectBufferAddress(directBuffer));
    if (!basePtr) return;

    const jlong cap = env->GetDirectBufferCapacity(directBuffer);
    if (byteOffset < 0 || static_cast<jlong>(byteOffset + numBytes) > cap) return;

    auto* pcm = reinterpret_cast<int16_t*>(basePtr + byteOffset);
    const int numFrames = numBytes / (channels * static_cast<int>(sizeof(int16_t)));
    if (numFrames > 0) {
        ctx->playbackPipeline.processInt16Interleaved(pcm, numFrames, channels);
    }
}

JNIEXPORT jlong JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeGetAnalysis(
    JNIEnv* env,
    jobject /*thiz*/,
    jlong handle,
    jboolean fromOboe,
    jfloatArray metricsOut12,
    jfloatArray spectrumOut256,
    jfloatArray eqResponseOut64
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return 0;

    const mx_dsp::AnalysisSnapshot snap = fromOboe
        ? ctx->oboeEngine.getAnalysisSnapshot()
        : ctx->playbackPipeline.getAnalysisSnapshot();

    if (metricsOut12 && env->GetArrayLength(metricsOut12) >= 12) {
        jfloat metrics[12] = {
            snap.peakL,
            snap.peakR,
            snap.rmsL,
            snap.rmsR,
            snap.peakDb,
            snap.rmsDb,
            snap.lufsMomentary,
            snap.stereoCorrelation,
            snap.dynamicRangeDb,
            snap.compressorGainReductionDb,
            snap.thdEstimatePercent,
            ctx->playbackPipeline.sampleRate()
        };
        env->SetFloatArrayRegion(metricsOut12, 0, 12, metrics);
    }

    if (spectrumOut256 && env->GetArrayLength(spectrumOut256) >= mx_dsp::kSpectrumBins) {
        env->SetFloatArrayRegion(spectrumOut256, 0, mx_dsp::kSpectrumBins, snap.spectrumDb.data());
    }

    if (eqResponseOut64 && env->GetArrayLength(eqResponseOut64) >= mx_dsp::kFreqResponsePoints) {
        env->SetFloatArrayRegion(eqResponseOut64, 0, mx_dsp::kFreqResponsePoints, snap.eqResponseDb.data());
    }

    return static_cast<jlong>(snap.clipCount);
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeResetClipCounter(JNIEnv* /*env*/, jobject /*thiz*/, jlong handle) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return;
    ctx->playbackPipeline.resetClipCounter();
    ctx->oboeEngine.resetClipCounter();
}

JNIEXPORT jboolean JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeStartOboe(
    JNIEnv* /*env*/,
    jobject /*thiz*/,
    jlong handle,
    jint sampleRate
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return JNI_FALSE;
    return ctx->oboeEngine.start(static_cast<int>(sampleRate)) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeStopOboe(JNIEnv* /*env*/, jobject /*thiz*/, jlong handle) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return;
    ctx->oboeEngine.stop();
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeConfigureTestSignal(
    JNIEnv* /*env*/,
    jobject /*thiz*/,
    jlong handle,
    jint signalType,
    jfloat freqHz,
    jfloat ampDb,
    jfloat earBalance,
    jboolean passThroughDsp
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return;
    ctx->oboeEngine.configureTestSignal(
        static_cast<mx_dsp::TestSignalType>(signalType),
        static_cast<float>(freqHz),
        static_cast<float>(ampDb),
        static_cast<float>(earBalance),
        passThroughDsp == JNI_TRUE
    );
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeLoadOboeReferencePcm(
    JNIEnv* env,
    jobject /*thiz*/,
    jlong handle,
    jfloatArray interleavedStereo,
    jint numFrames,
    jint sourceSampleRate
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx || !interleavedStereo || numFrames <= 0) return;

    const jsize len = env->GetArrayLength(interleavedStereo);
    if (len < numFrames * 2) return;

    std::vector<float> buf(static_cast<size_t>(numFrames) * 2u);
    env->GetFloatArrayRegion(interleavedStereo, 0, numFrames * 2, buf.data());
    ctx->oboeEngine.loadReferencePcm(buf.data(), static_cast<int>(numFrames), static_cast<int>(sourceSampleRate));
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeSetOboeSourceMode(
    JNIEnv* /*env*/,
    jobject /*thiz*/,
    jlong handle,
    jint mode,
    jboolean abBypass,
    jboolean loop
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx) return;
    ctx->oboeEngine.setSourceMode(
        static_cast<mx_dsp::OboeSourceMode>(mode),
        abBypass == JNI_TRUE,
        loop == JNI_TRUE
    );
}

JNIEXPORT void JNICALL
Java_com_mxclone_player_audio_NativeDspEngine_nativeGetOboeStatus(
    JNIEnv* env,
    jobject /*thiz*/,
    jlong handle,
    jintArray statusOut4
) {
    EngineContext* ctx = fromHandle(handle);
    if (!ctx || !statusOut4 || env->GetArrayLength(statusOut4) < 4) return;
    jint status[4] = {
        ctx->oboeEngine.isRunning() ? 1 : 0,
        ctx->oboeEngine.sampleRate(),
        ctx->oboeEngine.framesPerBurst(),
        ctx->oboeEngine.referencePosition()
    };
    env->SetIntArrayRegion(statusOut4, 0, 4, status);
}

} // extern "C"
