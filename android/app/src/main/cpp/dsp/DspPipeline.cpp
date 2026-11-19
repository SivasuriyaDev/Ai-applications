#include "DspPipeline.h"
#include <cmath>

#if defined(__ARM_NEON) && defined(__aarch64__)
#include <arm_neon.h>
#endif

namespace mx_dsp {

DspConfig buildSoundProfileConfig(int profileIndex, const DspConfig* baseConfig) noexcept {
    DspConfig cfg = baseConfig ? *baseConfig : DspConfig{};
    cfg.profileId = profileIndex;
    cfg.globalBypass = false;

    // Default neutral baseline before applying profile tuning
    cfg.eqEnabled = true;
    cfg.eqFreqsHz = kDefaultEqFreqs;
    cfg.eqShapes = {1, 0, 0, 0, 0, 0, 0, 0, 0, 2};
    cfg.eqQ = {0.72f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 0.72f};
    cfg.eqGainsDb = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0};

    cfg.bassEnabled = true;
    cfg.bassMode = static_cast<int>(BassMode::Natural);
    cfg.bassIntensity = 0.25f;
    cfg.subBassLevel = 0.22f;
    cfg.bassFrequencyHz = 70.0f;
    cfg.bassHarmonics = 0.20f;
    cfg.bassSaturation = 0.15f;
    cfg.bassBlend = 0.40f;
    cfg.bassOutputGainDb = 0.0f;

    cfg.tubeEnabled = false;
    cfg.tubeMode = static_cast<int>(TubeMode::Warm);
    cfg.tubeDrive = 0.30f;
    cfg.tubeBias = 0.12f;
    cfg.tubeHarmonicBlend = 0.40f;

    cfg.spatialEnabled = true;
    cfg.spatialMode = static_cast<int>(SpatialMode::Natural);
    cfg.stereoWidth = 1.08f;
    cfg.centerImage = 1.0f;
    cfg.sideGain = 1.05f;
    cfg.phaseDecorrelation = 0.15f;
    cfg.spatialIntensity = 0.45f;
    cfg.heightAir = 0.30f;
    cfg.dialogClarity = 0.25f;
    cfg.theaterSubSeparation = 0.72f;
    cfg.instrumentClarity = 0.65f;

    cfg.reverbEnabled = false;
    cfg.reverbPreset = static_cast<int>(ReverbPreset::ConcertHall);
    cfg.reverbRoomSize = 0.55f;
    cfg.reverbDecaySec = 1.6f;
    cfg.reverbDamping = 0.50f;
    cfg.reverbPreDelayMs = 16.0f;
    cfg.reverbWetLevel = 0.18f;
    cfg.reverbDryLevel = 1.0f;
    cfg.reverbWidth = 0.85f;

    cfg.compressorEnabled = true;
    cfg.compressorMode = static_cast<int>(CompressorMode::Balanced);
    cfg.compThresholdDb = -14.0f;
    cfg.compRatio = 2.1f;
    cfg.compAttackMs = 18.0f;
    cfg.compReleaseMs = 190.0f;
    cfg.compKneeDb = 8.0f;
    cfg.compMakeupDb = 1.0f;
    cfg.limiterEnabled = true;

    // 14 independently reconstructed profiles inspired by Samsung Music sound archetypes
    switch (profileIndex) {
        case 0: // 1. Natural (Pure Flat Reference)
            cfg.bassIntensity = 0.15f;
            cfg.subBassLevel = 0.12f;
            cfg.stereoWidth = 1.00f;
            cfg.sideGain = 1.00f;
            cfg.spatialIntensity = 0.25f;
            cfg.heightAir = 0.15f;
            cfg.dialogClarity = 0.15f;
            cfg.theaterSubSeparation = 0.0f;
            cfg.instrumentClarity = 0.0f;
            cfg.compressorMode = static_cast<int>(CompressorMode::Gentle);
            cfg.compRatio = 1.8f;
            cfg.compMakeupDb = 0.5f;
            break;

        case 1: // 2. Dynamic / SoundAlive+ (Effortless Free Clarity, Zero Ear-Fatigue, Uncompressed Headroom)
            cfg.eqGainsDb = {1.4f, 1.0f, -0.4f, -1.4f, -0.2f, 0.2f, 0.6f, 0.4f, 1.2f, 2.0f};
            cfg.bassMode = static_cast<int>(BassMode::Deep);
            cfg.bassIntensity = 0.24f;
            cfg.subBassLevel = 0.28f;
            cfg.bassHarmonics = 0.08f;
            cfg.bassSaturation = 0.05f;
            cfg.bassBlend = 0.45f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Natural);
            cfg.stereoWidth = 1.18f;
            cfg.centerImage = 1.00f;
            cfg.sideGain = 1.12f;
            cfg.phaseDecorrelation = 0.14f;
            cfg.spatialIntensity = 0.52f;
            cfg.heightAir = 0.48f;
            cfg.dialogClarity = 0.40f;
            cfg.theaterSubSeparation = 0.72f;
            cfg.instrumentClarity = 0.62f;
            // Pure untouched micro-dynamics: no compressor squeezing or makeup push!
            cfg.compressorEnabled = false;
            cfg.compressorMode = static_cast<int>(CompressorMode::Gentle);
            cfg.compThresholdDb = -8.0f;
            cfg.compRatio = 1.4f;
            cfg.compAttackMs = 28.0f;
            cfg.compMakeupDb = 0.0f;
            cfg.limiterCeilingDb = -0.6f;
            break;

        case 2: // 3. Bass (Deep Isolated Subwoofer + Effortless Fatigue-Free Vocals & Instruments)
            cfg.eqGainsDb = {3.2f, 2.4f, -0.2f, -1.4f, -0.2f, 0.4f, 0.8f, 0.6f, 1.2f, 1.8f};
            cfg.bassMode = static_cast<int>(BassMode::Deep);
            cfg.bassIntensity = 0.54f;
            cfg.subBassLevel = 0.54f;
            cfg.bassFrequencyHz = 60.0f;
            cfg.bassHarmonics = 0.18f;
            cfg.bassSaturation = 0.12f;
            cfg.bassBlend = 0.52f;
            cfg.centerImage = 1.00f;
            cfg.spatialIntensity = 0.48f;
            cfg.heightAir = 0.44f;
            cfg.dialogClarity = 0.40f;
            cfg.theaterSubSeparation = 0.85f;
            cfg.instrumentClarity = 0.64f;
            cfg.compressorEnabled = false;
            cfg.compressorMode = static_cast<int>(CompressorMode::Gentle);
            cfg.compThresholdDb = -8.0f;
            cfg.compRatio = 1.5f;
            cfg.compMakeupDb = 0.0f;
            cfg.limiterCeilingDb = -0.6f;
            break;

        case 3: // 4. Warm (Tube Amp Pro inspired warmth + smooth highs)
            cfg.eqGainsDb = {2.5f, 2.2f, 1.8f, 1.0f, 0.4f, -0.4f, -0.8f, -1.2f, -1.6f, -2.0f};
            cfg.bassMode = static_cast<int>(BassMode::Warm);
            cfg.bassIntensity = 0.48f;
            cfg.subBassLevel = 0.38f;
            cfg.tubeEnabled = true;
            cfg.tubeMode = static_cast<int>(TubeMode::Warm);
            cfg.tubeDrive = 0.58f;
            cfg.tubeBias = 0.22f;
            cfg.tubeHarmonicBlend = 0.68f;
            cfg.spatialIntensity = 0.45f;
            cfg.heightAir = 0.20f;
            cfg.compressorMode = static_cast<int>(CompressorMode::Gentle);
            break;

        case 4: // 5. Surround
            cfg.eqGainsDb = {2.6f, 2.0f, -0.4f, -1.2f, 0.0f, 1.0f, 2.0f, 2.6f, 3.2f, 2.6f};
            cfg.spatialMode = static_cast<int>(SpatialMode::Surround);
            cfg.stereoWidth = 1.58f;
            cfg.sideGain = 1.38f;
            cfg.phaseDecorrelation = 0.42f;
            cfg.spatialIntensity = 0.86f;
            cfg.heightAir = 0.65f;
            cfg.dialogClarity = 0.50f;
            cfg.theaterSubSeparation = 0.80f;
            cfg.instrumentClarity = 0.85f;
            cfg.reverbEnabled = true;
            cfg.reverbPreset = static_cast<int>(ReverbPreset::Studio);
            cfg.reverbRoomSize = 0.42f;
            cfg.reverbDecaySec = 0.95f;
            cfg.reverbWetLevel = 0.14f;
            break;

        case 5: // 6. Cinema (Theater Subwoofer + Wide Dialog/Instrument Stage)
            cfg.eqGainsDb = {4.8f, 3.8f, 0.2f, -1.4f, 0.4f, 2.0f, 3.0f, 2.8f, 2.6f, 2.2f};
            cfg.bassMode = static_cast<int>(BassMode::Deep);
            cfg.bassIntensity = 0.65f;
            cfg.subBassLevel = 0.62f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Cinema);
            cfg.stereoWidth = 1.46f;
            cfg.sideGain = 1.28f;
            cfg.spatialIntensity = 0.80f;
            cfg.heightAir = 0.68f;
            cfg.dialogClarity = 0.72f;
            cfg.theaterSubSeparation = 0.90f;
            cfg.instrumentClarity = 0.78f;
            cfg.reverbEnabled = true;
            cfg.reverbPreset = static_cast<int>(ReverbPreset::CinemaHall);
            cfg.reverbRoomSize = 0.68f;
            cfg.reverbDecaySec = 1.65f;
            cfg.reverbWetLevel = 0.18f;
            cfg.compressorMode = static_cast<int>(CompressorMode::Loudness);
            cfg.compThresholdDb = -20.0f;
            cfg.compRatio = 3.2f;
            cfg.compMakeupDb = 2.5f;
            break;

        case 6: // 7. Vocal (Clear Vocal)
            cfg.eqGainsDb = {-2.5f, -1.8f, -0.5f, 0.5f, 2.4f, 4.2f, 4.8f, 3.0f, 1.5f, 0.5f};
            cfg.bassIntensity = 0.12f;
            cfg.subBassLevel = 0.10f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Natural);
            cfg.centerImage = 1.24f;
            cfg.stereoWidth = 1.02f;
            cfg.spatialIntensity = 0.50f;
            cfg.dialogClarity = 0.88f;
            cfg.compressorMode = static_cast<int>(CompressorMode::Balanced);
            break;

        case 7: // 8. Classical (Acoustic hall ambience + air)
            cfg.eqGainsDb = {2.2f, 1.8f, 1.0f, 0.2f, -0.4f, -0.4f, 0.8f, 2.2f, 3.0f, 3.4f};
            cfg.bassMode = static_cast<int>(BassMode::Natural);
            cfg.bassIntensity = 0.28f;
            cfg.subBassLevel = 0.25f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Wide);
            cfg.stereoWidth = 1.38f;
            cfg.spatialIntensity = 0.72f;
            cfg.heightAir = 0.60f;
            cfg.reverbEnabled = true;
            cfg.reverbPreset = static_cast<int>(ReverbPreset::ConcertHall);
            cfg.reverbRoomSize = 0.74f;
            cfg.reverbDecaySec = 2.25f;
            cfg.reverbWetLevel = 0.26f;
            cfg.compressorMode = static_cast<int>(CompressorMode::Gentle);
            cfg.compRatio = 1.6f;
            break;

        case 8: // 9. Pop
            cfg.eqGainsDb = {-1.2f, 1.2f, 2.8f, 3.4f, 1.8f, 0.5f, -0.4f, 1.4f, 2.6f, 2.0f};
            cfg.bassMode = static_cast<int>(BassMode::Punch);
            cfg.bassIntensity = 0.45f;
            cfg.subBassLevel = 0.30f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Surround);
            cfg.stereoWidth = 1.25f;
            cfg.dialogClarity = 0.52f;
            cfg.compressorMode = static_cast<int>(CompressorMode::Punchy);
            break;

        case 9: // 10. Rock
            cfg.eqGainsDb = {4.0f, 3.4f, 1.8f, -1.2f, -1.8f, 0.4f, 2.6f, 3.8f, 4.2f, 3.5f};
            cfg.bassMode = static_cast<int>(BassMode::Punch);
            cfg.bassIntensity = 0.58f;
            cfg.subBassLevel = 0.36f;
            cfg.tubeEnabled = true;
            cfg.tubeMode = static_cast<int>(TubeMode::Rich);
            cfg.tubeDrive = 0.45f;
            cfg.tubeHarmonicBlend = 0.42f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Wide);
            cfg.stereoWidth = 1.30f;
            cfg.compressorMode = static_cast<int>(CompressorMode::Punchy);
            break;

        case 10: // 11. Electronic / EDM
            cfg.eqGainsDb = {5.4f, 4.6f, 0.8f, -1.4f, -0.8f, 0.6f, 2.2f, 3.5f, 4.2f, 3.8f};
            cfg.bassMode = static_cast<int>(BassMode::Deep);
            cfg.bassIntensity = 0.74f;
            cfg.subBassLevel = 0.74f;
            cfg.bassHarmonics = 0.42f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Immersive);
            cfg.stereoWidth = 1.50f;
            cfg.sideGain = 1.32f;
            cfg.spatialIntensity = 0.82f;
            cfg.heightAir = 0.72f;
            cfg.theaterSubSeparation = 0.88f;
            cfg.instrumentClarity = 0.80f;
            cfg.compressorMode = static_cast<int>(CompressorMode::Loudness);
            break;

        case 11: // 12. Headphone (Long-Session Zero-Fatigue Separation + Liquid Theater Sub)
            cfg.eqGainsDb = {1.6f, 1.2f, -0.4f, -1.4f, -0.2f, 0.2f, 0.5f, 0.2f, 1.0f, 1.8f};
            cfg.outputTarget = static_cast<int>(OutputTarget::Headphones);
            cfg.bassMode = static_cast<int>(BassMode::Studio);
            cfg.bassIntensity = 0.26f;
            cfg.subBassLevel = 0.32f;
            cfg.bassHarmonics = 0.06f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Natural);
            cfg.stereoWidth = 1.18f;
            cfg.centerImage = 1.00f;
            cfg.phaseDecorrelation = 0.14f;
            cfg.spatialIntensity = 0.56f;
            cfg.heightAir = 0.46f;
            cfg.dialogClarity = 0.36f;
            cfg.theaterSubSeparation = 0.76f;
            cfg.instrumentClarity = 0.66f;
            cfg.compressorEnabled = false;
            cfg.compMakeupDb = 0.0f;
            break;

        case 12: // 13. Balanced
            cfg.eqGainsDb = {0.8f, 0.5f, 0.0f, -0.6f, 0.0f, 0.2f, 0.4f, 0.4f, 0.8f, 1.2f};
            cfg.bassMode = static_cast<int>(BassMode::Studio);
            cfg.bassIntensity = 0.18f;
            cfg.subBassLevel = 0.18f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Natural);
            cfg.stereoWidth = 1.10f;
            cfg.spatialIntensity = 0.42f;
            cfg.compressorEnabled = false;
            cfg.compMakeupDb = 0.0f;
            break;

        case 13: // 14. Night (Low-volume loudness leveling + bass trim + dialogue focus)
            cfg.eqGainsDb = {-3.5f, -2.0f, 0.5f, 1.2f, 2.2f, 3.2f, 2.8f, 1.2f, -1.0f, -2.5f};
            cfg.bassMode = static_cast<int>(BassMode::Natural);
            cfg.bassIntensity = 0.10f;
            cfg.subBassLevel = 0.05f;
            cfg.spatialMode = static_cast<int>(SpatialMode::Natural);
            cfg.centerImage = 1.18f;
            cfg.stereoWidth = 1.05f;
            cfg.dialogClarity = 0.78f;
            cfg.compressorMode = static_cast<int>(CompressorMode::NightListening);
            cfg.compThresholdDb = -26.0f;
            cfg.compRatio = 4.5f;
            cfg.compMakeupDb = 5.5f;
            break;
    }

    return cfg;
}

DspPipeline::DspPipeline() noexcept {
    configSlots_[0] = buildSoundProfileConfig(1); // Dynamic default
    configSlots_[1] = configSlots_[0];
    audioConfig_ = configSlots_[0];
    prepare(48000.0f, 2);
}

void DspPipeline::prepare(float sampleRate, int numChannels) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    numChannels_ = (numChannels == 1) ? 1 : 2;

    inputGain_.configure(sampleRate_, 12.0f);
    outputGain_.configure(sampleRate_, 12.0f);
    inputGain_.reset(1.0f);
    outputGain_.reset(1.0f);

    adaptive_.prepare(sampleRate_);
    eq_.prepare(sampleRate_);
    bass_.prepare(sampleRate_);
    tube_.prepare(sampleRate_);
    spatial_.prepare(sampleRate_);
    reverb_.prepare(sampleRate_);
    hearing_.prepare(sampleRate_);
    dynamics_.prepare(sampleRate_);
    analyzer_.prepare(sampleRate_);
    testGen_.prepare(sampleRate_);

    appliedSeq_ = 0; // Force module update on next block
    applyLatestConfigIfChanged();
}

void DspPipeline::reset() noexcept {
    adaptive_.reset();
    eq_.reset();
    bass_.reset();
    tube_.reset();
    spatial_.reset();
    reverb_.reset();
    hearing_.reset();
    dynamics_.reset();
    analyzer_.reset();
    scratchL_.fill(0.0f);
    scratchR_.fill(0.0f);
}

void DspPipeline::setConfig(const DspConfig& cfg) noexcept {
    const int cur = activeSlot_.load(std::memory_order_acquire);
    const int next = 1 - cur;
    configSlots_[next] = cfg;
    activeSlot_.store(next, std::memory_order_release);
    configSeq_.fetch_add(1, std::memory_order_release);
}

DspConfig DspPipeline::getConfig() const noexcept {
    const int cur = activeSlot_.load(std::memory_order_acquire);
    return configSlots_[cur];
}

void DspPipeline::applyLatestConfigIfChanged() noexcept {
    const uint64_t seq = configSeq_.load(std::memory_order_acquire);
    if (seq == appliedSeq_) return;

    const int cur = activeSlot_.load(std::memory_order_acquire);
    audioConfig_ = configSlots_[cur];
    appliedSeq_ = seq;

    inputGain_.setTarget(dbToLinear(clampFloat(audioConfig_.masterInputGainDb, -18.0f, 18.0f)));
    // Perceptual boost curve matching 100..200% boost (+0..+12 dB) when volumeBoostPercent > 100
    const float boostDb = (audioConfig_.volumeBoostPercent > 100)
        ? ((clampFloat(static_cast<float>(audioConfig_.volumeBoostPercent), 100.0f, 200.0f) - 100.0f) / 100.0f) * 12.0f
        : 0.0f;
    outputGain_.setTarget(dbToLinear(clampFloat(audioConfig_.masterOutputGainDb + boostDb, -24.0f, 18.0f)));

    adaptive_.update(audioConfig_);
    eq_.update(audioConfig_);
    bass_.update(audioConfig_);
    tube_.update(audioConfig_);
    spatial_.update(audioConfig_);
    reverb_.update(audioConfig_);
    hearing_.update(audioConfig_);
    dynamics_.update(audioConfig_);
}

void DspPipeline::processChunkPlanar(
    float* left,
    float* right,
    int frames,
    int channels,
    const DspConfig& cfg
) noexcept {
    // Master input gain
    for (int i = 0; i < frames; ++i) {
        const float g = inputGain_.next();
        left[i] *= g;
        if (channels == 2 && right != nullptr) {
            right[i] *= g;
        }
    }

    if (!cfg.globalBypass) {
        // Measure raw song spectral balance and apply smooth per-song adaptive contour first
        adaptive_.process(left, right, frames, channels);

        std::array<bool, kNumModules> executed{};
        for (int idx = 0; idx < kNumModules; ++idx) {
            const int modId = cfg.moduleOrder[idx];
            if (modId < 0 || modId >= kNumModules || executed[modId]) continue;
            executed[modId] = true;

            switch (static_cast<ModuleId>(modId)) {
                case ModuleId::Eq:
                    eq_.process(left, right, frames, channels);
                    break;
                case ModuleId::Bass:
                    bass_.process(left, right, frames, channels);
                    break;
                case ModuleId::Tube:
                    tube_.process(left, right, frames, channels);
                    break;
                case ModuleId::Spatial:
                    spatial_.process(left, right, frames, channels);
                    break;
                case ModuleId::Reverb:
                    reverb_.process(left, right, frames, channels);
                    break;
                case ModuleId::Hearing:
                    hearing_.process(left, right, frames, channels);
                    break;
                case ModuleId::Compressor:
                    dynamics_.processCompressor(left, right, frames, channels);
                    break;
                case ModuleId::Limiter:
                    // Limiter always runs after output boost gain below for hardware excursion & clip protection
                    break;
            }
        }
    }

    // Master output gain / 200% boost applied right before Limiter safety ceiling
    for (int i = 0; i < frames; ++i) {
        const float g = outputGain_.next();
        left[i] *= g;
        if (channels == 2 && right != nullptr) {
            right[i] *= g;
        }
    }

    if (!cfg.globalBypass) {
        dynamics_.processLimiter(left, right, frames, channels);
    }

    analyzer_.pushSamples(left, right, frames, channels);
}

void DspPipeline::processPlanar(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!left || numFrames <= 0) return;
    applyLatestConfigIfChanged();

    const int channels = (numChannels == 1) ? 1 : 2;
    int offset = 0;
    while (offset < numFrames) {
        const int chunk = std::min(kMaxBlockFrames, numFrames - offset);
        processChunkPlanar(
            left + offset,
            (channels == 2 && right != nullptr) ? (right + offset) : nullptr,
            chunk,
            channels,
            audioConfig_
        );
        offset += chunk;
    }

    // Publish lightweight analyzer snapshot double-buffered for lock-free UI reads
    std::array<float, kFreqResponsePoints> eqResp{};
    eq_.computeFrequencyResponse(audioConfig_, eqResp.data(), kFreqResponsePoints);
    const int nextSnap = 1 - activeSnapSlot_.load(std::memory_order_acquire);
    snapshotSlots_[nextSnap] = analyzer_.buildSnapshot(
        dynamics_.lastGainReductionDb(),
        dynamics_.clipCount(),
        eqResp
    );
    activeSnapSlot_.store(nextSnap, std::memory_order_release);
}

void DspPipeline::processFloatInterleaved(float* interleaved, int numFrames, int numChannels) noexcept {
    if (!interleaved || numFrames <= 0) return;
    applyLatestConfigIfChanged();

    const int channels = (numChannels == 1) ? 1 : 2;
    int offset = 0;

    while (offset < numFrames) {
        const int chunk = std::min(kMaxBlockFrames, numFrames - offset);
        float* ptr = interleaved + offset * channels;

        if (channels == 2) {
#if defined(__ARM_NEON) && defined(__aarch64__)
            int i = 0;
            for (; i + 3 < chunk; i += 4) {
                float32x4x2_t deint = vld2q_f32(ptr + i * 2);
                vst1q_f32(scratchL_.data() + i, deint.val[0]);
                vst1q_f32(scratchR_.data() + i, deint.val[1]);
            }
            for (; i < chunk; ++i) {
                scratchL_[i] = ptr[i * 2];
                scratchR_[i] = ptr[i * 2 + 1];
            }
#else
            for (int i = 0; i < chunk; ++i) {
                scratchL_[i] = ptr[i * 2];
                scratchR_[i] = ptr[i * 2 + 1];
            }
#endif
            processChunkPlanar(scratchL_.data(), scratchR_.data(), chunk, 2, audioConfig_);

#if defined(__ARM_NEON) && defined(__aarch64__)
            int j = 0;
            for (; j + 3 < chunk; j += 4) {
                float32x4x2_t packed;
                packed.val[0] = vld1q_f32(scratchL_.data() + j);
                packed.val[1] = vld1q_f32(scratchR_.data() + j);
                vst2q_f32(ptr + j * 2, packed);
            }
            for (; j < chunk; ++j) {
                ptr[j * 2] = scratchL_[j];
                ptr[j * 2 + 1] = scratchR_[j];
            }
#else
            for (int i = 0; i < chunk; ++i) {
                ptr[i * 2] = scratchL_[i];
                ptr[i * 2 + 1] = scratchR_[i];
            }
#endif
        } else {
            for (int i = 0; i < chunk; ++i) {
                scratchL_[i] = ptr[i];
            }
            processChunkPlanar(scratchL_.data(), nullptr, chunk, 1, audioConfig_);
            for (int i = 0; i < chunk; ++i) {
                ptr[i] = scratchL_[i];
            }
        }

        offset += chunk;
    }

    std::array<float, kFreqResponsePoints> eqResp{};
    eq_.computeFrequencyResponse(audioConfig_, eqResp.data(), kFreqResponsePoints);
    const int nextSnap = 1 - activeSnapSlot_.load(std::memory_order_acquire);
    snapshotSlots_[nextSnap] = analyzer_.buildSnapshot(
        dynamics_.lastGainReductionDb(),
        dynamics_.clipCount(),
        eqResp
    );
    activeSnapSlot_.store(nextSnap, std::memory_order_release);
}

void DspPipeline::processInt16Interleaved(int16_t* interleaved, int numFrames, int numChannels) noexcept {
    if (!interleaved || numFrames <= 0) return;
    applyLatestConfigIfChanged();

    constexpr float kInvInt16 = 1.0f / 32768.0f;
    const int channels = (numChannels == 1) ? 1 : 2;
    int offset = 0;

    while (offset < numFrames) {
        const int chunk = std::min(kMaxBlockFrames, numFrames - offset);
        int16_t* ptr = interleaved + offset * channels;

        if (channels == 2) {
            for (int i = 0; i < chunk; ++i) {
                scratchL_[i] = static_cast<float>(ptr[i * 2]) * kInvInt16;
                scratchR_[i] = static_cast<float>(ptr[i * 2 + 1]) * kInvInt16;
            }
            processChunkPlanar(scratchL_.data(), scratchR_.data(), chunk, 2, audioConfig_);
            for (int i = 0; i < chunk; ++i) {
                const int32_t lOut = static_cast<int32_t>(std::lrintf(clampFloat(scratchL_[i], -1.0f, 1.0f) * 32767.0f));
                const int32_t rOut = static_cast<int32_t>(std::lrintf(clampFloat(scratchR_[i], -1.0f, 1.0f) * 32767.0f));
                ptr[i * 2] = static_cast<int16_t>(lOut);
                ptr[i * 2 + 1] = static_cast<int16_t>(rOut);
            }
        } else {
            for (int i = 0; i < chunk; ++i) {
                scratchL_[i] = static_cast<float>(ptr[i]) * kInvInt16;
            }
            processChunkPlanar(scratchL_.data(), nullptr, chunk, 1, audioConfig_);
            for (int i = 0; i < chunk; ++i) {
                const int32_t lOut = static_cast<int32_t>(std::lrintf(clampFloat(scratchL_[i], -1.0f, 1.0f) * 32767.0f));
                ptr[i] = static_cast<int16_t>(lOut);
            }
        }

        offset += chunk;
    }

    std::array<float, kFreqResponsePoints> eqResp{};
    eq_.computeFrequencyResponse(audioConfig_, eqResp.data(), kFreqResponsePoints);
    const int nextSnap = 1 - activeSnapSlot_.load(std::memory_order_acquire);
    snapshotSlots_[nextSnap] = analyzer_.buildSnapshot(
        dynamics_.lastGainReductionDb(),
        dynamics_.clipCount(),
        eqResp
    );
    activeSnapSlot_.store(nextSnap, std::memory_order_release);
}

void DspPipeline::configureTestSignal(
    TestSignalType type,
    float freqHz,
    float amplitudeDb,
    float earBalance,
    bool passThroughDsp
) noexcept {
    testGen_.configure(type, freqHz, amplitudeDb, earBalance);
    testPassThroughDsp_.store(passThroughDsp, std::memory_order_release);
}

void DspPipeline::renderTestSignalFloat(float* interleaved, int numFrames, int numChannels) noexcept {
    if (!interleaved || numFrames <= 0) return;
    const int channels = (numChannels == 1) ? 1 : 2;
    int offset = 0;
    while (offset < numFrames) {
        const int chunk = std::min(kMaxBlockFrames, numFrames - offset);
        testGen_.generate(scratchL_.data(), (channels == 2) ? scratchR_.data() : nullptr, chunk, channels);
        float* dst = interleaved + offset * channels;
        if (channels == 2) {
            for (int i = 0; i < chunk; ++i) {
                dst[i * 2] = scratchL_[i];
                dst[i * 2 + 1] = scratchR_[i];
            }
        } else {
            for (int i = 0; i < chunk; ++i) {
                dst[i] = scratchL_[i];
            }
        }
        offset += chunk;
    }
    if (testPassThroughDsp_.load(std::memory_order_acquire)) {
        processFloatInterleaved(interleaved, numFrames, channels);
    }
}

AnalysisSnapshot DspPipeline::getAnalysisSnapshot() const noexcept {
    const int cur = activeSnapSlot_.load(std::memory_order_acquire);
    return snapshotSlots_[cur];
}

void DspPipeline::resetClipCounter() noexcept {
    dynamics_.resetClipCount();
}

} // namespace mx_dsp
