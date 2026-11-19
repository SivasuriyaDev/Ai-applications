#include "SpatialSurroundModule.h"
#include <cmath>

namespace mx_dsp {

void SpatialSurroundModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    centerGain_.configure(sampleRate_, 14.0f);
    sideGain_.configure(sampleRate_, 14.0f);
    decorrMix_.configure(sampleRate_, 14.0f);
    crossfeedGain_.configure(sampleRate_, 14.0f);
    xtalkCancelGain_.configure(sampleRate_, 14.0f);

    decorrAp1_.configure(FilterShape::AllPass, sampleRate_, 420.0, 0.7071, 0.0);
    decorrAp2_.configure(FilterShape::AllPass, sampleRate_, 1850.0, 0.7071, 0.0);
    bassLpL_.configure(FilterShape::LowPass, sampleRate_, 110.0, 0.7071, 0.0);
    bassLpR_.configure(FilterShape::LowPass, sampleRate_, 110.0, 0.7071, 0.0);
    lastHeightDb_ = -99.0f;
    lastDialogDb_ = -99.0f;
    reset();
}

void SpatialSurroundModule::reset() noexcept {
    delayL_.fill(0.0f);
    delayR_.fill(0.0f);
    ringIdx_ = 0;
    shadowL_ = 0.0f;
    shadowR_ = 0.0f;
    decorrAp1_.reset();
    decorrAp2_.reset();
    bassLpL_.reset();
    bassLpR_.reset();
    heightL_.reset();
    heightR_.reset();
    dialogL_.reset();
    dialogR_.reset();
}

void SpatialSurroundModule::update(const DspConfig& cfg) noexcept {
    enabled_ = cfg.spatialEnabled && !cfg.globalBypass;
    if (!enabled_) return;

    const int resolved = (cfg.outputTarget == static_cast<int>(OutputTarget::Auto))
        ? cfg.detectedOutput
        : cfg.outputTarget;
    isSpeakers_ = (resolved == static_cast<int>(OutputTarget::Speakers));

    float widthMul = 1.0f;
    float decorrScale = 0.25f;
    float heightMul = 1.0f;
    float dialogMul = 1.0f;

    switch (static_cast<SpatialMode>(cfg.spatialMode)) {
        case SpatialMode::Natural:
            widthMul = 0.85f; decorrScale = 0.12f; heightMul = 0.70f; dialogMul = 0.80f;
            break;
        case SpatialMode::Wide:
            widthMul = 1.25f; decorrScale = 0.35f; heightMul = 0.90f; dialogMul = 0.85f;
            break;
        case SpatialMode::Surround:
            widthMul = 1.15f; decorrScale = 0.30f; heightMul = 1.00f; dialogMul = 0.95f;
            break;
        case SpatialMode::Cinema:
            widthMul = 1.20f; decorrScale = 0.28f; heightMul = 1.15f; dialogMul = 1.25f;
            break;
        case SpatialMode::Immersive:
            widthMul = 1.35f; decorrScale = 0.42f; heightMul = 1.30f; dialogMul = 1.05f;
            break;
    }

    const float intensity = clampFloat(cfg.spatialIntensity, 0.0f, 1.0f);
    const float effWidth = clampFloat(cfg.stereoWidth * widthMul, 0.0f, 2.0f);
    const float effSideGain = clampFloat(cfg.sideGain, 0.0f, 2.0f) * effWidth;

    centerGain_.setTarget(clampFloat(cfg.centerImage, 0.5f, 1.5f));
    // Clamp effective side gain safely when spatial intensity is low so mono compatibility stays solid
    sideGain_.setTarget(1.0f + (effSideGain - 1.0f) * intensity);
    decorrMix_.setTarget(clampFloat(cfg.phaseDecorrelation, 0.0f, 1.0f) * decorrScale * intensity);

    if (isSpeakers_) {
        delaySamples_ = clampFloat(0.00018f * sampleRate_, 1.0f, static_cast<float>(kRingSize - 2));
        crossfeedGain_.setTarget(0.0f);
        xtalkCancelGain_.setTarget(0.32f * intensity);
    } else {
        delaySamples_ = clampFloat(0.00048f * sampleRate_, 1.0f, static_cast<float>(kRingSize - 2));
        const float alpha = static_cast<float>(2.0 * kPi * 4600.0 / sampleRate_);
        shadowCoeff_ = clampFloat(alpha / (1.0f + alpha), 0.05f, 0.95f);
        crossfeedGain_.setTarget((0.06f + 0.18f * intensity));
        xtalkCancelGain_.setTarget(0.0f);
    }

    const float heightDb = clampFloat(cfg.heightAir, 0.0f, 1.0f) * 4.2f * heightMul * intensity;
    const float dialogDb = clampFloat(cfg.dialogClarity, 0.0f, 1.0f) * 4.5f * dialogMul * intensity;

    if (std::fabs(heightDb - lastHeightDb_) > 0.05f) {
        heightL_.configure(FilterShape::HighShelf, sampleRate_, 7800.0, 0.72, heightDb);
        heightR_.configure(FilterShape::HighShelf, sampleRate_, 7800.0, 0.72, heightDb);
        lastHeightDb_ = heightDb;
    }
    if (std::fabs(dialogDb - lastDialogDb_) > 0.05f) {
        dialogL_.configure(FilterShape::Peaking, sampleRate_, 2500.0, 1.15, dialogDb);
        dialogR_.configure(FilterShape::Peaking, sampleRate_, 2500.0, 1.15, dialogDb);
        lastDialogDb_ = dialogDb;
    }
}

void SpatialSurroundModule::process(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!enabled_ || numFrames <= 0) return;

    if (numChannels != 2 || right == nullptr) {
        for (int i = 0; i < numFrames; ++i) {
            left[i] = dialogL_.process(heightL_.process(left[i]));
        }
        return;
    }

    for (int i = 0; i < numFrames; ++i) {
        const float cGain = centerGain_.next();
        const float sGain = sideGain_.next();
        const float dMix = decorrMix_.next();
        const float cFeed = crossfeedGain_.next();
        const float xTalk = xtalkCancelGain_.next();

        const float inL = left[i];
        const float inR = right[i];

        // Elliptical crossover: keep sub-bass (<110Hz) solid & mono-coherent so stereo widening NEVER cancels bass!
        const float lowL = bassLpL_.process(inL);
        const float lowR = bassLpR_.process(inR);
        const float lowMono = 0.5f * (lowL + lowR);
        const float hiL = inL - lowL;
        const float hiR = inR - lowR;

        // Mid/Side decomposition with controlled phase decorrelation on highs/mids only (>110Hz)
        const float mid = 0.5f * (hiL + hiR) * cGain;
        const float rawSide = 0.5f * (hiL - hiR);
        const float apSide = decorrAp2_.process(decorrAp1_.process(rawSide));
        const float side = ((1.0f - dMix) * rawSide + dMix * apSide) * sGain;

        const float norm = 1.0f / std::max(1.0f, 1.0f + std::max(0.0f, sGain - 1.0f) * 0.25f);
        float outHiL = (mid + side) * norm;
        float outHiR = (mid - side) * norm;

        // Ring buffer for acoustic ITD crossfeed (headphones) / crosstalk cancellation (speakers) on >110Hz
        delayL_[ringIdx_] = hiL;
        delayR_[ringIdx_] = hiR;
        const int readIdx = (ringIdx_ - delaySamples_) & kRingMask;
        const float delL = delayL_[readIdx];
        const float delR = delayR_[readIdx];
        ringIdx_ = (ringIdx_ + 1) & kRingMask;

        if (cFeed > 0.0001f) {
            shadowL_ = flushDenormal(shadowL_ + shadowCoeff_ * (delL - shadowL_));
            shadowR_ = flushDenormal(shadowR_ + shadowCoeff_ * (delR - shadowR_));
            outHiL += shadowR_ * cFeed;
            outHiR += shadowL_ * cFeed;
        } else if (xTalk > 0.0001f) {
            outHiL -= delR * xTalk;
            outHiR -= delL * xTalk;
        }

        // Recombine phase-coherent mono sub-bass + wide spatial upper stage
        const float outL = lowMono + outHiL;
        const float outR = lowMono + outHiR;

        left[i] = flushDenormal(dialogL_.process(heightL_.process(outL)));
        right[i] = flushDenormal(dialogR_.process(heightR_.process(outR)));
    }
}

} // namespace mx_dsp
