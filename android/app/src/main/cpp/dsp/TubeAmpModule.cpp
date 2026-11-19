#include "TubeAmpModule.h"
#include <cmath>

namespace mx_dsp {

namespace {
inline float shapeTriode(float x, float drive, float bias) noexcept {
    // Asymmetric triode transfer curve: produces warm 2nd (even) and smooth 3rd (odd) harmonics
    const float shifted = x * drive + bias;
    const float pos = (shifted >= 0.0f)
        ? fastTanh(shifted * 1.18f)
        : fastTanh(shifted * 0.86f) * 0.93f;
    const float zeroRef = fastTanh(bias * 1.18f);
    const float norm = std::max(0.65f, fastTanh(drive * 0.95f));
    return (pos - zeroRef) / norm;
}
} // namespace

void TubeAmpModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    const float osRate = sampleRate_ * 2.0f;
    const float aaCutoff = std::min(19500.0f, sampleRate_ * 0.41f);

    upsampleLpL_.configure(FilterShape::LowPass, osRate, aaCutoff, 0.7071, 0.0);
    upsampleLpR_.configure(FilterShape::LowPass, osRate, aaCutoff, 0.7071, 0.0);
    downsampleLpL_.configure(FilterShape::LowPass, osRate, aaCutoff, 0.7071, 0.0);
    downsampleLpR_.configure(FilterShape::LowPass, osRate, aaCutoff, 0.7071, 0.0);
    dcBlockL_.configure(FilterShape::HighPass, sampleRate_, 14.0, 0.7071, 0.0);
    dcBlockR_.configure(FilterShape::HighPass, sampleRate_, 14.0, 0.7071, 0.0);
    subBypassLpL_.configure(FilterShape::LowPass, sampleRate_, 105.0, 0.7071, 0.0);
    subBypassLpR_.configure(FilterShape::LowPass, sampleRate_, 105.0, 0.7071, 0.0);

    inGain_.configure(sampleRate_, 12.0f);
    driveParam_.configure(sampleRate_, 12.0f);
    biasParam_.configure(sampleRate_, 12.0f);
    blendParam_.configure(sampleRate_, 12.0f);
    outGain_.configure(sampleRate_, 12.0f);
    lastMode_ = -1;
    reset();
}

void TubeAmpModule::reset() noexcept {
    upsampleLpL_.reset();
    upsampleLpR_.reset();
    downsampleLpL_.reset();
    downsampleLpR_.reset();
    dcBlockL_.reset();
    dcBlockR_.reset();
    toneTiltL_.reset();
    toneTiltR_.reset();
    subBypassLpL_.reset();
    subBypassLpR_.reset();
    prevL_ = 0.0f;
    prevR_ = 0.0f;
}

void TubeAmpModule::update(const DspConfig& cfg) noexcept {
    const float blend = clampFloat(cfg.tubeHarmonicBlend, 0.0f, 1.0f);
    enabled_ = cfg.tubeEnabled && !cfg.globalBypass && blend > 0.001f;
    if (!enabled_) return;

    float driveScale = 1.0f;
    float biasOffset = 0.0f;
    float tiltGainDb = -0.8f;

    switch (static_cast<TubeMode>(cfg.tubeMode)) {
        case TubeMode::Warm:
            driveScale = 1.0f; biasOffset = 0.04f; tiltGainDb = -1.2f;
            break;
        case TubeMode::Vintage:
            driveScale = 1.35f; biasOffset = 0.12f; tiltGainDb = -2.2f;
            break;
        case TubeMode::Clean:
            driveScale = 0.65f; biasOffset = 0.02f; tiltGainDb = 0.0f;
            break;
        case TubeMode::Rich:
            driveScale = 1.55f; biasOffset = 0.16f; tiltGainDb = -0.5f;
            break;
        case TubeMode::SoftSaturation:
            driveScale = 1.15f; biasOffset = 0.0f; tiltGainDb = -0.4f;
            break;
    }

    if (lastMode_ != cfg.tubeMode) {
        toneTiltL_.configure(FilterShape::HighShelf, sampleRate_, 6800.0, 0.7, tiltGainDb);
        toneTiltR_.configure(FilterShape::HighShelf, sampleRate_, 6800.0, 0.7, tiltGainDb);
        lastMode_ = cfg.tubeMode;
    }

    inGain_.setTarget(dbToLinear(clampFloat(cfg.tubeInputGainDb, -12.0f, 12.0f)));
    driveParam_.setTarget(1.0f + clampFloat(cfg.tubeDrive, 0.0f, 1.0f) * 2.8f * driveScale);
    biasParam_.setTarget(clampFloat(cfg.tubeBias + biasOffset, 0.0f, 0.45f));
    blendParam_.setTarget(blend);
    outGain_.setTarget(dbToLinear(clampFloat(cfg.tubeOutputGainDb, -12.0f, 12.0f)));
}

void TubeAmpModule::process(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!enabled_ || numFrames <= 0) return;

    for (int i = 0; i < numFrames; ++i) {
        const float gIn = inGain_.next();
        const float drive = driveParam_.next();
        const float bias = biasParam_.next();
        const float blend = blendParam_.next();
        const float gOut = outGain_.next();

        const float dryL = left[i];
        const float subCleanL = subBypassLpL_.process(dryL);
        const float xL = (dryL - subCleanL) * gIn;
        const float midL = 0.5f * (prevL_ + xL);
        prevL_ = xL;

        // 2x oversampled interpolation + anti-aliased nonlinear waveshaping on >105Hz ONLY (zero bass IMD fog!)
        const float osL0 = downsampleLpL_.process(shapeTriode(upsampleLpL_.process(midL), drive, bias));
        const float osL1 = downsampleLpL_.process(shapeTriode(upsampleLpL_.process(xL), drive, bias));
        (void)osL0;
        const float wetL = subCleanL * gIn + toneTiltL_.process(dcBlockL_.process(osL1));
        left[i] = flushDenormal(((1.0f - blend) * dryL + blend * wetL) * gOut);

        if (numChannels == 2 && right != nullptr) {
            const float dryR = right[i];
            const float subCleanR = subBypassLpR_.process(dryR);
            const float xR = (dryR - subCleanR) * gIn;
            const float midR = 0.5f * (prevR_ + xR);
            prevR_ = xR;

            const float osR0 = downsampleLpR_.process(shapeTriode(upsampleLpR_.process(midR), drive, bias));
            const float osR1 = downsampleLpR_.process(shapeTriode(upsampleLpR_.process(xR), drive, bias));
            (void)osR0;
            const float wetR = subCleanR * gIn + toneTiltR_.process(dcBlockR_.process(osR1));
            right[i] = flushDenormal(((1.0f - blend) * dryR + blend * wetR) * gOut);
        }
    }
}

} // namespace mx_dsp
