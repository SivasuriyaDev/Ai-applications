#include "OboeAudioEngine.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace mx_dsp {

OboeAudioEngine::OboeAudioEngine() noexcept = default;

OboeAudioEngine::~OboeAudioEngine() {
    stop();
}

bool OboeAudioEngine::start(int requestedSampleRate) noexcept {
    stop();
    const int clampedSr = std::max(8000, std::min(192000, requestedSampleRate));
    requestedSampleRate_.store(clampedSr, std::memory_order_release);
    return openAndStartStream(clampedSr);
}

bool OboeAudioEngine::openAndStartStream(int requestedSampleRate) noexcept {
    oboe::AudioStreamBuilder builder;
    builder.setDirection(oboe::Direction::Output)
        ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
        ->setSharingMode(oboe::SharingMode::Shared)
        ->setFormat(oboe::AudioFormat::Float)
        ->setChannelCount(oboe::ChannelCount::Stereo)
        ->setSampleRate(requestedSampleRate)
        ->setSampleRateConversionQuality(oboe::SampleRateConversionQuality::Best)
        ->setDataCallback(this)
        ->setErrorCallback(this);

    oboe::Result result = builder.openStream(stream_);
    if (result != oboe::Result::OK || !stream_) {
        // Fallback: let Android/AAudio choose native device sample rate
        oboe::AudioStreamBuilder fallbackBuilder;
        fallbackBuilder.setDirection(oboe::Direction::Output)
            ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
            ->setSharingMode(oboe::SharingMode::Shared)
            ->setFormat(oboe::AudioFormat::Float)
            ->setChannelCount(oboe::ChannelCount::Stereo)
            ->setDataCallback(this)
            ->setErrorCallback(this);
        result = fallbackBuilder.openStream(stream_);
        if (result != oboe::Result::OK || !stream_) {
            isRunning_.store(false, std::memory_order_release);
            return false;
        }
    }

    const int sr = std::max(8000, stream_->getSampleRate());
    const int ch = std::max(1, stream_->getChannelCount());
    actualSampleRate_.store(sr, std::memory_order_release);
    framesPerBurst_.store(std::max(64, stream_->getFramesPerBurst()), std::memory_order_release);

    pipeline_.prepare(static_cast<float>(sr), ch);
    pipeline_.reset();

    result = stream_->requestStart();
    if (result != oboe::Result::OK) {
        stream_->close();
        stream_.reset();
        isRunning_.store(false, std::memory_order_release);
        return false;
    }

    isRunning_.store(true, std::memory_order_release);
    return true;
}

void OboeAudioEngine::stop() noexcept {
    isRunning_.store(false, std::memory_order_release);
    std::shared_ptr<oboe::AudioStream> localStream = std::move(stream_);
    if (localStream) {
        localStream->requestStop();
        localStream->close();
    }
}

void OboeAudioEngine::setConfig(const DspConfig& cfg) noexcept {
    pipeline_.setConfig(cfg);
}

void OboeAudioEngine::configureTestSignal(
    TestSignalType type,
    float freqHz,
    float amplitudeDb,
    float earBalance,
    bool passThroughDsp
) noexcept {
    pipeline_.configureTestSignal(type, freqHz, amplitudeDb, earBalance, passThroughDsp);
}

void OboeAudioEngine::loadReferencePcm(
    const float* interleavedStereo,
    int numFrames,
    int sourceSampleRate
) noexcept {
    if (!interleavedStereo || numFrames <= 0) {
        refFrameCount_.store(0, std::memory_order_release);
        refReadFrame_.store(0, std::memory_order_release);
        return;
    }

    refUploadLock_.store(true, std::memory_order_release);
    const int inactiveSlot = 1 - activeRefBuf_.load(std::memory_order_acquire);
    const size_t sampleCount = static_cast<size_t>(numFrames) * 2u;
    refBuffers_[inactiveSlot].resize(sampleCount);
    std::memcpy(refBuffers_[inactiveSlot].data(), interleavedStereo, sampleCount * sizeof(float));

    refSourceSampleRate_.store(std::max(8000, sourceSampleRate), std::memory_order_release);
    refFrameCount_.store(numFrames, std::memory_order_release);
    refReadFrame_.store(0, std::memory_order_release);
    activeRefBuf_.store(inactiveSlot, std::memory_order_release);
    refUploadLock_.store(false, std::memory_order_release);
}

void OboeAudioEngine::setSourceMode(OboeSourceMode mode, bool abBypass, bool loop) noexcept {
    sourceMode_.store(static_cast<int>(mode), std::memory_order_release);
    abBypass_.store(abBypass, std::memory_order_release);
    loopReference_.store(loop, std::memory_order_release);
}

AnalysisSnapshot OboeAudioEngine::getAnalysisSnapshot() const noexcept {
    return pipeline_.getAnalysisSnapshot();
}

void OboeAudioEngine::resetClipCounter() noexcept {
    pipeline_.resetClipCounter();
}

oboe::DataCallbackResult OboeAudioEngine::onAudioReady(
    oboe::AudioStream* audioStream,
    void* audioData,
    int32_t numFrames
) {
    float* out = static_cast<float*>(audioData);
    const int channels = audioStream ? std::max(1, audioStream->getChannelCount()) : 2;
    if (!out || numFrames <= 0) {
        return oboe::DataCallbackResult::Continue;
    }

    const int mode = sourceMode_.load(std::memory_order_acquire);
    if (mode == static_cast<int>(OboeSourceMode::ReferencePcm)) {
        const int totalFrames = refFrameCount_.load(std::memory_order_acquire);
        if (refUploadLock_.load(std::memory_order_acquire) || totalFrames <= 0) {
            std::memset(out, 0, static_cast<size_t>(numFrames * channels) * sizeof(float));
            return oboe::DataCallbackResult::Continue;
        }

        const int slot = activeRefBuf_.load(std::memory_order_acquire);
        const std::vector<float>& src = refBuffers_[slot];
        if (static_cast<int>(src.size()) < totalFrames * 2) {
            std::memset(out, 0, static_cast<size_t>(numFrames * channels) * sizeof(float));
            return oboe::DataCallbackResult::Continue;
        }

        const int streamSr = std::max(8000, actualSampleRate_.load(std::memory_order_acquire));
        const int srcSr = std::max(8000, refSourceSampleRate_.load(std::memory_order_acquire));
        const double step = static_cast<double>(srcSr) / static_cast<double>(streamSr);
        const bool loop = loopReference_.load(std::memory_order_acquire);
        double pos = static_cast<double>(refReadFrame_.load(std::memory_order_acquire));

        for (int i = 0; i < numFrames; ++i) {
            int idx0 = static_cast<int>(pos);
            if (idx0 >= totalFrames) {
                if (loop) {
                    pos = std::fmod(pos, static_cast<double>(totalFrames));
                    idx0 = static_cast<int>(pos);
                } else {
                    for (int c = 0; c < channels; ++c) {
                        out[i * channels + c] = 0.0f;
                    }
                    continue;
                }
            }

            const int idx1 = (idx0 + 1 < totalFrames) ? (idx0 + 1) : (loop ? 0 : idx0);
            const float frac = static_cast<float>(pos - static_cast<double>(idx0));
            const float l0 = src[idx0 * 2];
            const float r0 = src[idx0 * 2 + 1];
            const float l1 = src[idx1 * 2];
            const float r1 = src[idx1 * 2 + 1];
            const float l = l0 + (l1 - l0) * frac;
            const float r = r0 + (r1 - r0) * frac;

            if (channels == 1) {
                out[i] = 0.5f * (l + r);
            } else {
                out[i * channels] = l;
                out[i * channels + 1] = r;
                for (int c = 2; c < channels; ++c) {
                    out[i * channels + c] = 0.0f;
                }
            }
            pos += step;
        }

        if (loop && totalFrames > 0) {
            pos = std::fmod(pos, static_cast<double>(totalFrames));
        } else if (pos > static_cast<double>(totalFrames)) {
            pos = static_cast<double>(totalFrames);
        }
        refReadFrame_.store(static_cast<int>(pos), std::memory_order_release);

        if (!abBypass_.load(std::memory_order_acquire)) {
            pipeline_.processFloatInterleaved(out, numFrames, channels);
        }
        return oboe::DataCallbackResult::Continue;
    }

    // Default: TestSignal mode (uses DspPipeline DSP bypass flag internally)
    pipeline_.renderTestSignalFloat(out, numFrames, channels);
    return oboe::DataCallbackResult::Continue;
}

void OboeAudioEngine::onErrorAfterClose(oboe::AudioStream* /*audioStream*/, oboe::Result error) {
    if (error == oboe::Result::ErrorDisconnected && isRunning_.load(std::memory_order_acquire)) {
        openAndStartStream(requestedSampleRate_.load(std::memory_order_acquire));
    } else {
        isRunning_.store(false, std::memory_order_release);
    }
}

} // namespace mx_dsp
