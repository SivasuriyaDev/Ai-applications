#pragma once

#include "../dsp/DspPipeline.h"
#include <cstdint>
#include <cstring>
#include <oboe/Oboe.h>
#include <array>
#include <atomic>
#include <memory>
#include <vector>

namespace mx_dsp {

enum class OboeSourceMode : int {
    TestSignal = 0,
    ReferencePcm = 1
};

class OboeAudioEngine : public oboe::AudioStreamDataCallback,
                        public oboe::AudioStreamErrorCallback {
public:
    OboeAudioEngine() noexcept;
    ~OboeAudioEngine() override;

    OboeAudioEngine(const OboeAudioEngine&) = delete;
    OboeAudioEngine& operator=(const OboeAudioEngine&) = delete;

    bool start(int requestedSampleRate = 48000) noexcept;
    void stop() noexcept;
    bool isRunning() const noexcept { return isRunning_.load(std::memory_order_acquire); }

    void setConfig(const DspConfig& cfg) noexcept;

    void configureTestSignal(
        TestSignalType type,
        float freqHz,
        float amplitudeDb,
        float earBalance,
        bool passThroughDsp
    ) noexcept;

    // Loads stereo float PCM into double-buffered reference storage safely off the audio thread
    void loadReferencePcm(const float* interleavedStereo, int numFrames, int sourceSampleRate) noexcept;
    void setSourceMode(OboeSourceMode mode, bool abBypass, bool loop) noexcept;

    int sampleRate() const noexcept { return actualSampleRate_.load(std::memory_order_acquire); }
    int framesPerBurst() const noexcept { return framesPerBurst_.load(std::memory_order_acquire); }
    int referenceFrameCount() const noexcept { return refFrameCount_.load(std::memory_order_acquire); }
    int referencePosition() const noexcept { return refReadFrame_.load(std::memory_order_acquire); }

    AnalysisSnapshot getAnalysisSnapshot() const noexcept;
    void resetClipCounter() noexcept;

    // oboe::AudioStreamDataCallback
    oboe::DataCallbackResult onAudioReady(
        oboe::AudioStream* audioStream,
        void* audioData,
        int32_t numFrames
    ) override;

    // oboe::AudioStreamErrorCallback
    void onErrorAfterClose(oboe::AudioStream* audioStream, oboe::Result error) override;

private:
    bool openAndStartStream(int requestedSampleRate) noexcept;

    std::shared_ptr<oboe::AudioStream> stream_;
    DspPipeline pipeline_;

    std::atomic<bool> isRunning_{false};
    std::atomic<int> actualSampleRate_{48000};
    std::atomic<int> framesPerBurst_{192};

    std::atomic<int> sourceMode_{static_cast<int>(OboeSourceMode::TestSignal)};
    std::atomic<bool> abBypass_{false};
    std::atomic<bool> loopReference_{true};

    // Double-buffered reference PCM frames (pre-resampled off the audio thread if needed, stereo interleaved)
    std::array<std::vector<float>, 2> refBuffers_{};
    std::atomic<int> activeRefBuf_{0};
    std::atomic<int> refFrameCount_{0};
    std::atomic<int> refSourceSampleRate_{48000};
    std::atomic<int> refReadFrame_{0};
    std::atomic<bool> refUploadLock_{false};
    std::atomic<int> requestedSampleRate_{48000};
};

} // namespace mx_dsp
