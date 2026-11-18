#include "BassEnhancerModule.h"
#include <cmath>

namespace mx_dsp {

void BassEnhancerModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    harmBlend_.configure(sampleRate_, 15.0f);
    satDrive_.configure(sampleRate_, 15.0f);
    outGain_.configure(sampleRate_, 15.0f);

    fastAtt_ = 1.0f - std::exp(-1.0f / (0.002f * sampleRate_));
    fastRel_ = 1.0f - std::exp(-1.0f / (0.025f * sampleRate_));
    slowAtt_ = 1.0f - std::exp(-1.0f / (0.030f * sampleRate_));
    slowRel_ = 1.0f - std::exp(-1.0f / (0.140f * sampleRate_));

    lastIntensity_ = -1.0f;
    lastSubBass_ = -1.0f;
    lastFreq_ = -1.0f;
    lastMode_ = -1;
    reset();
}

void BassEnhancerModule::reset() noexcept {
    protectHpfL_.reset();
    protectHpfR_.reset();
    subShelfL_.reset();
    subShelfR_.reset();
    punchPeakL_.reset();
    punchPeakR_.reset();
    mudTrimL_.reset();
    mudTrimR_.reset();
    harmLp_.reset();
    harmBp_.reset();
    envFast_ = 0.0f;
    envSlow_ = 0.0f;
}

void BassEnhancerModule::update(const DspConfig& cfg) noexcept {
    enabled_ = cfg.bassEnabled && !cfg.globalBypass && (cfg.bassIntensity > 0.001f || cfg.subBassLevel > 0.001f);
    if (!enabled_) return;

    const float intensity = clampFloat(cfg.bassIntensity, 0.0f, 1.0f);
    const float subLevel = clampFloat(cfg.subBassLevel, 0.0f, 1.0f);
    const float freq = clampFloat(cfg.bassFrequencyHz, 35.0f, 145.0f);
    const int mode = cfg.bassMode;

    float shelfScale = 1.0f;
    float punchScale = 0.7f;
    float hpfHz = 24.0f;
    float mudCutScale = 0.28f;
    float qPunch = 1.1f;

    switch (static_cast<BassMode>(mode)) {
        case BassMode::Natural:
            shelfScale = 0.90f; punchScale = 0.65f; hpfHz = 24.0f; mudCutScale = 0.25f; qPunch = 1.0f;
            break;
        case BassMode::Deep:
            shelfScale = 1.25f; punchScale = 0.55f; hpfHz = 20.0f; mudCutScale = 0.35f; qPunch = 0.9f;
            break;
        case BassMode::Punch:
            shelfScale = 0.85f; punchScale = 1.35f; hpfHz = 32.0f; mudCutScale = 0.40f; qPunch = 1.4f;
            break;
        case BassMode::Warm:
            shelfScale = 1.05f; punchScale = 0.95f; hpfHz = 26.0f; mudCutScale = 0.15f; qPunch = 0.85f;
            break;
        case BassMode::Studio:
            shelfScale = 0.75f; punchScale = 0.70f; hpfHz = 28.0f; mudCutScale = 0.32f; qPunch = 1.15f;
            break;
    }

    if (cfg.outputTarget == static_cast<int>(OutputTarget::Speakers) ||
        (cfg.outputTarget == static_cast<int>(OutputTarget::Auto) &&
         cfg.detectedOutput == static_cast<int>(OutputTarget::Speakers))) {
        hpfHz = std::max(hpfHz, 45.0f);
    }

    if (std::fabs(intensity - lastIntensity_) > 0.004f ||
        std::fabs(subLevel - lastSubBass_) > 0.004f ||
        std::fabs(freq - lastFreq_) > 0.4f ||
        mode != lastMode_) {

        const float subDb = std::min(7.5f, (subLevel * 5.2f + intensity * 2.2f) * shelfScale);
        const float punchDb = std::min(6.5f, intensity * 4.2f * punchScale);
        const float mudDb = -std::min(3.5f, (intensity + subLevel) * 1.4f * mudCutScale);

        protectHpfL_.configure(FilterShape::HighPass, sampleRate_, hpfHz, 0.7071, 0.0);
        protectHpfR_.configure(FilterShape::HighPass, sampleRate_, hpfHz, 0.7071, 0.0);

        subShelfL_.configure(FilterShape::LowShelf, sampleRate_, std::max(32.0f, freq * 0.78f), 0.72, subDb);
        subShelfR_.configure(FilterShape::LowShelf, sampleRate_, std::max(32.0f, freq * 0.78f), 0.72, subDb);

        punchPeakL_.configure(FilterShape::Peaking, sampleRate_, freq * 1.35f, qPunch, punchDb);
        punchPeakR_.configure(FilterShape::Peaking, sampleRate_, freq * 1.35f, qPunch, punchDb);

        mudTrimL_.configure(FilterShape::Peaking, sampleRate_, 230.0, 1.35, mudDb);
        mudTrimR_.configure(FilterShape::Peaking, sampleRate_, 230.0, 1.35, mudDb);

        harmLp_.configure(FilterShape::LowPass, sampleRate_, std::min(140.0f, freq * 1.5f), 0.78, 0.0);
        harmBp_.configure(FilterShape::BandPass, sampleRate_, std::min(280.0f, freq * 2.2f), 0.90, 0.0);

        lastIntensity_ = intensity;
        lastSubBass_ = subLevel;
        lastFreq_ = freq;
        lastMode_ = mode;
    }

    const float harmAmount = clampFloat(cfg.bassHarmonics, 0.0f, 1.0f) * clampFloat(cfg.bassBlend, 0.0f, 1.0f);
    harmBlend_.setTarget(harmAmount * 0.42f);
    satDrive_.setTarget(1.0f + clampFloat(cfg.bassSaturation, 0.0f, 1.0f) * 3.8f);
    outGain_.setTarget(dbToLinear(clampFloat(cfg.bassOutputGainDb, -6.0f, 6.0f)));
}

void BassEnhancerModule::process(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!enabled_ || numFrames <= 0) return;

    for (int i = 0; i < numFrames; ++i) {
        const float hBlend = harmBlend_.next();
        const float drive = satDrive_.next();
        const float gain = outGain_.next();

        const float inL = left[i];
        const float inR = (numChannels == 2 && right != nullptr) ? right[i] : inL;

        // Excursion & DC protection
        const float cleanL = protectHpfL_.process(inL);
        const float cleanR = (numChannels == 2 && right != nullptr) ? protectHpfR_.process(inR) : cleanL;

        // Psychoacoustic missing-fundamental harmonic bass path (low-frequency asymmetric saturation)
        const float monoLow = harmLp_.process(0.5f * (cleanL + cleanR));
        const float absLow = std::fabs(monoLow);
        envFast_ += (absLow > envFast_ ? fastAtt_ : fastRel_) * (absLow - envFast_);
        envSlow_ += (absLow > envSlow_ ? slowAtt_ : slowRel_) * (absLow - envSlow_);
        const float transientBoost = 1.0f + clampFloat((envFast_ - envSlow_) * 2.5f, 0.0f, 0.75f);

        // Even + odd harmonics clamped for controlled low-frequency saturation
        const float driven = monoLow * drive * transientBoost;
        const float satHarm = fastTanh(driven) + 0.22f * driven * std::fabs(driven);
        const float harmonicLayer = harmBp_.process(clampFloat(satHarm, -1.0f, 1.0f)) * hBlend;

        // Contour shaping
        float outL = mudTrimL_.process(punchPeakL_.process(subShelfL_.process(cleanL))) + harmonicLayer;
        outL = flushDenormal(outL * gain);
        left[i] = outL;

        if (numChannels == 2 && right != nullptr) {
            float outR = mudTrimR_.process(punchPeakR_.process(subShelfR_.process(cleanR))) + harmonicLayer;
            outR = flushDenormal(outR * gain);
            right[i] = outR;
        }
    }
}

} // namespace mx_dsp
