#include "DynamicsModule.h"
#include <cmath>

namespace mx_dsp {

void DynamicsModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    compMakeupGain_.configure(sampleRate_, 12.0f);
    lookaheadSamples_ = clampFloat(0.002f * sampleRate_, 8.0f, static_cast<float>(kMaxLookaheadSamples - 2));
    scHpfL_.configure(FilterShape::HighPass, sampleRate_, 125.0, 0.7071, 0.0);
    scHpfR_.configure(FilterShape::HighPass, sampleRate_, 125.0, 0.7071, 0.0);
    reset();
}

void DynamicsModule::reset() noexcept {
    compEnvSq_ = 0.0f;
    compGainEnvDb_ = 0.0f;
    lastGainReductionDb_ = 0.0f;
    scHpfL_.reset();
    scHpfR_.reset();
    limGain_ = 1.0f;
    lookL_.fill(0.0f);
    lookR_.fill(0.0f);
    lookIdx_ = 0;
    clipCount_ = 0;
}

void DynamicsModule::update(const DspConfig& cfg) noexcept {
    compEnabled_ = cfg.compressorEnabled && !cfg.globalBypass;
    limEnabled_ = cfg.limiterEnabled && !cfg.globalBypass;

    if (compEnabled_) {
        rmsMode_ = cfg.compressorRmsDetection;
        float thresh = clampFloat(cfg.compThresholdDb, -48.0f, 0.0f);
        float ratio = clampFloat(cfg.compRatio, 1.0f, 16.0f);
        float attackMs = clampFloat(cfg.compAttackMs, 0.5f, 120.0f);
        float releaseMs = clampFloat(cfg.compReleaseMs, 15.0f, 1000.0f);
        float kneeDb = clampFloat(cfg.compKneeDb, 0.0f, 18.0f);
        float makeupDb = clampFloat(cfg.compMakeupDb, -6.0f, 18.0f);

        switch (static_cast<CompressorMode>(cfg.compressorMode)) {
            case CompressorMode::Gentle:
                ratio = std::min(ratio, 2.0f);
                kneeDb = std::max(kneeDb, 8.0f);
                break;
            case CompressorMode::Balanced:
                attackMs = std::max(16.0f, attackMs);
                break;
            case CompressorMode::Punchy:
                attackMs = std::max(22.0f, attackMs);
                releaseMs = std::min(140.0f, releaseMs);
                break;
            case CompressorMode::Loudness:
                thresh = std::min(thresh, -19.0f);
                ratio = std::max(ratio, 3.0f);
                break;
            case CompressorMode::NightListening:
                thresh = std::min(thresh, -24.0f);
                ratio = std::max(ratio, 4.2f);
                makeupDb = std::max(makeupDb, 4.5f);
                break;
        }

        compThresholdDb_ = thresh;
        compRatio_ = ratio;
        compKneeDb_ = kneeDb;
        compAttCoeff_ = 1.0f - std::exp(-1.0f / (attackMs * 0.001f * sampleRate_));
        compRelCoeff_ = 1.0f - std::exp(-1.0f / (releaseMs * 0.001f * sampleRate_));
        compMakeupGain_.setTarget(dbToLinear(makeupDb));
    }

    if (limEnabled_) {
        const float ceilDb = clampFloat(cfg.limiterCeilingDb, -6.0f, -0.05f);
        limCeilingLin_ = dbToLinear(ceilDb);
        limSoftClip_ = cfg.limiterSoftClip;
        const float relMs = clampFloat(cfg.limiterReleaseMs, 10.0f, 500.0f);
        limRelCoeff_ = 1.0f - std::exp(-1.0f / (relMs * 0.001f * sampleRate_));
    }
}

void DynamicsModule::processCompressor(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!compEnabled_ || numFrames <= 0) {
        lastGainReductionDb_ = 0.0f;
        return;
    }

    const float halfKnee = compKneeDb_ * 0.5f;
    const float slope = 1.0f - (1.0f / std::max(1.0f, compRatio_));
    float maxGr = 0.0f;

    for (int i = 0; i < numFrames; ++i) {
        const float l = left[i];
        const float r = (numChannels == 2 && right != nullptr) ? right[i] : l;
        const float makeup = compMakeupGain_.next();

        // 125 Hz high-pass sidechain detector lets deep sub-bass breathe freely without choking the mix
        const float scL = scHpfL_.process(l);
        const float scR = (numChannels == 2 && right != nullptr) ? scHpfR_.process(r) : scL;

        float levelDb = -120.0f;
        if (rmsMode_) {
            const float instSq = 0.5f * (scL * scL + scR * scR);
            const float rmsCoeff = (instSq > compEnvSq_) ? compAttCoeff_ : compRelCoeff_;
            compEnvSq_ = flushDenormal(compEnvSq_ + rmsCoeff * (instSq - compEnvSq_));
            levelDb = 10.0f * std::log10(std::max(1.0e-12f, compEnvSq_));
        } else {
            const float peak = std::max(std::fabs(scL), std::fabs(scR));
            levelDb = linearToDb(peak);
        }

        // Soft-knee gain reduction computation
        float targetGrDb = 0.0f;
        const float diff = levelDb - compThresholdDb_;
        if (compKneeDb_ > 0.01f && diff > -halfKnee && diff < halfKnee) {
            const float x = diff + halfKnee;
            targetGrDb = slope * (x * x) / (2.0f * compKneeDb_);
        } else if (diff >= halfKnee) {
            targetGrDb = slope * diff;
        }

        const float envCoeff = (targetGrDb > compGainEnvDb_) ? compAttCoeff_ : compRelCoeff_;
        compGainEnvDb_ = flushDenormal(compGainEnvDb_ + envCoeff * (targetGrDb - compGainEnvDb_));
        maxGr = std::max(maxGr, compGainEnvDb_);

        const float gain = dbToLinear(-compGainEnvDb_) * makeup;
        left[i] = flushDenormal(l * gain);
        if (numChannels == 2 && right != nullptr) {
            right[i] = flushDenormal(r * gain);
        }
    }

    lastGainReductionDb_ = maxGr;
}

void DynamicsModule::processLimiter(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (numFrames <= 0) return;

    if (!limEnabled_) {
        for (int i = 0; i < numFrames; ++i) {
            const float l = left[i];
            const float r = (numChannels == 2 && right != nullptr) ? right[i] : 0.0f;
            if (std::fabs(l) > 1.0f || std::fabs(r) > 1.0f) {
                ++clipCount_;
            }
        }
        return;
    }

    // Keep soft-clip onset high (0.91) so dynamic bass transients stay open and un-squashed
    const float softThresh = limCeilingLin_ * 0.91f;
    const float softRange = std::max(0.01f, limCeilingLin_ - softThresh);

    for (int i = 0; i < numFrames; ++i) {
        const float inL = left[i];
        const float inR = (numChannels == 2 && right != nullptr) ? right[i] : inL;

        // Read lookahead delayed audio
        const int readIdx = (lookIdx_ - lookaheadSamples_ + kMaxLookaheadSamples) % kMaxLookaheadSamples;
        float delL = lookL_[readIdx];
        float delR = lookR_[readIdx];

        lookL_[lookIdx_] = inL;
        lookR_[lookIdx_] = inR;
        lookIdx_ = (lookIdx_ + 1) % kMaxLookaheadSamples;

        // Instant peak detection on incoming signal gives true lookahead gain reduction
        const float futurePeak = std::max(std::fabs(inL), std::fabs(inR));
        const float delayedPeak = std::max(std::fabs(delL), std::fabs(delR));
        const float peak = std::max(futurePeak, delayedPeak);

        const float requiredGain = (peak > limCeilingLin_) ? (limCeilingLin_ / peak) : 1.0f;
        if (requiredGain < limGain_) {
            // Instant attack
            limGain_ = requiredGain;
        } else {
            // Smooth release
            limGain_ += limRelCoeff_ * (1.0f - limGain_);
        }

        float outL = delL * limGain_;
        float outR = delR * limGain_;

        if (limSoftClip_) {
            auto softClipFn = [&](float s) noexcept -> float {
                const float a = std::fabs(s);
                if (a <= softThresh) return s;
                const float sign = (s >= 0.0f) ? 1.0f : -1.0f;
                const float excess = (a - softThresh) / softRange;
                return sign * (softThresh + softRange * fastTanh(excess));
            };
            outL = softClipFn(outL);
            outR = softClipFn(outR);
        }

        if (std::fabs(outL) > 1.0f || std::fabs(outR) > 1.0f) {
            ++clipCount_;
        }

        left[i] = clampFloat(flushDenormal(outL), -limCeilingLin_, limCeilingLin_);
        if (numChannels == 2 && right != nullptr) {
            right[i] = clampFloat(flushDenormal(outR), -limCeilingLin_, limCeilingLin_);
        }
    }
}

} // namespace mx_dsp
