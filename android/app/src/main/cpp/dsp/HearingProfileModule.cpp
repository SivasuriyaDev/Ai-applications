#include "HearingProfileModule.h"
#include <cmath>

namespace mx_dsp {

void HearingProfileModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    lastL_.fill(999.0f);
    lastR_.fill(999.0f);
    reset();
}

void HearingProfileModule::reset() noexcept {
    for (int i = 0; i < kNumEqBands; ++i) {
        leftBands_[i].reset();
        rightBands_[i].reset();
    }
}

void HearingProfileModule::update(const DspConfig& cfg) noexcept {
    enabled_ = cfg.hearingEnabled && !cfg.globalBypass;
    if (!enabled_) return;

    for (int i = 0; i < kNumEqBands; ++i) {
        const float gL = clampFloat(cfg.hearingLeftDb[i], -12.0f, 12.0f);
        const float gR = clampFloat(cfg.hearingRightDb[i], -12.0f, 12.0f);
        const FilterShape shape = (i == 0)
            ? FilterShape::LowShelf
            : (i == kNumEqBands - 1 ? FilterShape::HighShelf : FilterShape::Peaking);
        const float q = (shape == FilterShape::Peaking) ? 1.15f : 0.72f;
        const float freq = clampFloat(kDefaultEqFreqs[i], 20.0f, sampleRate_ * 0.46f);

        if (std::fabs(gL - lastL_[i]) > 0.02f) {
            leftBands_[i].configure(shape, sampleRate_, freq, q, gL);
            lastL_[i] = gL;
        }
        if (std::fabs(gR - lastR_[i]) > 0.02f) {
            rightBands_[i].configure(shape, sampleRate_, freq, q, gR);
            lastR_[i] = gR;
        }
    }
}

void HearingProfileModule::process(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!enabled_ || numFrames <= 0) return;

    if (numChannels == 2 && right != nullptr) {
        for (int i = 0; i < numFrames; ++i) {
            float l = left[i];
            float r = right[i];
            for (int b = 0; b < kNumEqBands; ++b) {
                l = leftBands_[b].process(l);
                r = rightBands_[b].process(r);
            }
            left[i] = flushDenormal(l);
            right[i] = flushDenormal(r);
        }
    } else {
        for (int i = 0; i < numFrames; ++i) {
            float l = left[i];
            for (int b = 0; b < kNumEqBands; ++b) {
                l = leftBands_[b].process(l);
            }
            left[i] = flushDenormal(l);
        }
    }
}

} // namespace mx_dsp
