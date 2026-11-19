#pragma once

#include "AdaptiveSpectralModule.h"
#include "AudioAnalyzerModule.h"
#include "BassEnhancerModule.h"
#include "BiquadEqModule.h"
#include "ConcertHallReverbModule.h"
#include "DspCommon.h"
#include "DynamicsModule.h"
#include "HearingProfileModule.h"
#include "SpatialSurroundModule.h"
#include "TestSignalGenerator.h"
#include "TubeAmpModule.h"

#include <array>
#include <atomic>
#include <cstdint>

namespace mx_dsp {

class DspPipeline {
public:
    static constexpr int kMaxBlockFrames = 4096;

    DspPipeline() noexcept;

    void prepare(float sampleRate, int numChannels) noexcept;
    void reset() noexcept;

    // Wait-free/lock-free config update safe to call from UI/JNI thread
    void setConfig(const DspConfig& cfg) noexcept;
    DspConfig getConfig() const noexcept;

    // Real-time audio thread entry points (ZERO heap allocations)
    void processFloatInterleaved(float* interleaved, int numFrames, int numChannels) noexcept;
    void processInt16Interleaved(int16_t* interleaved, int numFrames, int numChannels) noexcept;
    void processPlanar(float* left, float* right, int numFrames, int numChannels) noexcept;

    void configureTestSignal(
        TestSignalType type,
        float freqHz,
        float amplitudeDb,
        float earBalance,
        bool passThroughDsp
    ) noexcept;
    void renderTestSignalFloat(float* interleaved, int numFrames, int numChannels) noexcept;

    AnalysisSnapshot getAnalysisSnapshot() const noexcept;
    void resetClipCounter() noexcept;

    float sampleRate() const noexcept { return sampleRate_; }
    int numChannels() const noexcept { return numChannels_; }
    std::array<float, 4> adaptiveDeltasDb() const noexcept { return adaptive_.currentDeltasDb(); }

private:
    void applyLatestConfigIfChanged() noexcept;
    void processChunkPlanar(float* left, float* right, int frames, int channels, const DspConfig& cfg) noexcept;

    float sampleRate_ = 48000.0f;
    int numChannels_ = 2;

    // Double-buffered config slots for lock-free UI -> Audio thread sync
    std::array<DspConfig, 2> configSlots_{};
    std::atomic<int> activeSlot_{0};
    std::atomic<uint64_t> configSeq_{1};
    uint64_t appliedSeq_ = 0;
    DspConfig audioConfig_{};

    // Pre-allocated audio scratch buffers (NEVER resized inside process*)
    std::array<float, kMaxBlockFrames> scratchL_{};
    std::array<float, kMaxBlockFrames> scratchR_{};

    SmoothedParam inputGain_{};
    SmoothedParam outputGain_{};

    AdaptiveSpectralModule adaptive_;
    BiquadEqModule eq_;
    BassEnhancerModule bass_;
    TubeAmpModule tube_;
    SpatialSurroundModule spatial_;
    ConcertHallReverbModule reverb_;
    HearingProfileModule hearing_;
    DynamicsModule dynamics_;
    AudioAnalyzerModule analyzer_;
    TestSignalGenerator testGen_;

    std::atomic<bool> testPassThroughDsp_{true};
    mutable std::atomic<uint32_t> snapSeq_{0};
    std::array<AnalysisSnapshot, 2> snapshotSlots_{};
    std::atomic<int> activeSnapSlot_{0};
};

} // namespace mx_dsp
