#include "BassEnhancerModule.h"
#include <cmath>

namespace mx_dsp {

void BassEnhancerModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    harmBlend_.configure(sampleRate_, 15.0f);
    satDrive_.configure(sampleRate_, 15.0f);
    outGain_.configure(sampleRate_, 15.0f);

    fastAtt_ = 1.0f - std::exp(-1.0f / (0.002f * sampleRate_));
    fastRel_ = 1.0f - std::exp(-1.0f / (0.030f * sampleRate_));
    slowAtt_ = 1.0f - std::exp(-1.0f / (0.035f * sampleRate_));
    slowRel_ = 1.0f - std::exp(-1.0f / (0.160f * sampleRate_));

    lastIntensity_ = -1.0f;
    lastSubBass_ = -1.0f;
    lastFreq_ = -1.0f;
    lastMode_ = -1;
    lastIsSpeakers_ = -1;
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
    harmDcState_ = 0.0f;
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

    // Free, open, rich bass voicing: wide low-Q sub bloom + clean mud dip + gentle rumble HPF
    float shelfScale = 1.0f;
    float punchScale = 0.58f;
    float hpfHz = 18.0f;
    float mudCutScale = 0.55f;
    float qPunch = 0.82f;

    switch (static_cast<BassMode>(mode)) {
        case BassMode::Natural:
            shelfScale = 1.00f; punchScale = 0.55f; hpfHz = 18.0f; mudCutScale = 0.50f; qPunch = 0.78f;
            break;
        case BassMode::Deep:
            shelfScale = 1.32f; punchScale = 0.45f; hpfHz = 18.0f; mudCutScale = 0.65f; qPunch = 0.72f;
            break;
        case BassMode::Punch:
            shelfScale = 0.92f; punchScale = 1.15f; hpfHz = 24.0f; mudCutScale = 0.72f; qPunch = 1.05f;
            break;
        case BassMode::Warm:
            shelfScale = 1.12f; punchScale = 0.78f; hpfHz = 20.0f; mudCutScale = 0.35f; qPunch = 0.72f;
            break;
        case BassMode::Studio:
            shelfScale = 0.85f; punchScale = 0.58f; hpfHz = 20.0f; mudCutScale = 0.55f; qPunch = 0.88f;
            break;
    }

    const int isSpeakers =
        (cfg.outputTarget == static_cast<int>(OutputTarget::Speakers) ||
         (cfg.outputTarget == static_cast<int>(OutputTarget::Auto) &&
          cfg.detectedOutput == static_cast<int>(OutputTarget::Speakers))) ? 1 : 0;

    if (isSpeakers) {
        // Gentle 38 Hz excursion guard (instead of choking 58 Hz cut) so speakers still feel full
        hpfHz = std::max(hpfHz, 38.0f);
    }

    if (std::fabs(intensity - lastIntensity_) > 0.004f ||
        std::fabs(subLevel - lastSubBass_) > 0.004f ||
        std::fabs(freq - lastFreq_) > 0.4f ||
        mode != lastMode_ ||
        isSpeakers != lastIsSpeakers_) {

        // Balanced sub-bloom shelf + focused kick punch + gentle surgical 195 Hz tidy dip (never hollows vocal body!)
        const float subDb = std::min(5.6f, (subLevel * 4.2f + intensity * 1.8f) * shelfScale);
        const float punchDb = std::min(3.6f, intensity * 2.6f * punchScale);
        const float mudDb = -std::min(1.4f, (intensity * 0.55f + subLevel * 0.60f) * mudCutScale);

        protectHpfL_.configure(FilterShape::HighPass, sampleRate_, hpfHz, 0.7071, 0.0);
        protectHpfR_.configure(FilterShape::HighPass, sampleRate_, hpfHz, 0.7071, 0.0);

        // Wide Q=0.60 low shelf sounds liquid, spacious, and un-boomy
        subShelfL_.configure(FilterShape::LowShelf, sampleRate_, std::max(34.0f, freq * 0.80f), 0.60, subDb);
        subShelfR_.configure(FilterShape::LowShelf, sampleRate_, std::max(34.0f, freq * 0.80f), 0.60, subDb);

        // Keep punch focused on deep kick fundamental instead of bleeding into 100-150 Hz instruments
        punchPeakL_.configure(FilterShape::Peaking, sampleRate_, freq, qPunch, punchDb);
        punchPeakR_.configure(FilterShape::Peaking, sampleRate_, freq, qPunch, punchDb);

        // Gentle tight 195 Hz tidy dip preserves 250-500 Hz vocal & guitar chest warmth
        mudTrimL_.configure(FilterShape::Peaking, sampleRate_, 195.0, 1.45, mudDb);
        mudTrimR_.configure(FilterShape::Peaking, sampleRate_, 195.0, 1.45, mudDb);

        harmLp_.configure(FilterShape::LowPass, sampleRate_, std::min(105.0f, freq * 1.35f), 0.75, 0.0);
        harmBp_.configure(FilterShape::BandPass, sampleRate_, std::min(185.0f, freq * 1.85f), 0.90, 0.0);

        lastIntensity_ = intensity;
        lastSubBass_ = subLevel;
        lastFreq_ = freq;
        lastMode_ = mode;
        lastIsSpeakers_ = isSpeakers;
    }

    const float harmAmount = clampFloat(cfg.bassHarmonics, 0.0f, 1.0f) * clampFloat(cfg.bassBlend, 0.0f, 1.0f);
    // Headphones play true deep sub-bass directly; keep upper harmonics subtle (0.12) to avoid muddying instruments
    harmBlend_.setTarget(harmAmount * (isSpeakers ? 0.40f : 0.12f));
    satDrive_.setTarget(1.0f + clampFloat(cfg.bassSaturation, 0.0f, 1.0f) * 2.4f);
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

        // Gentle sub-sonic DC & excursion guard
        const float cleanL = protectHpfL_.process(inL);
        const float cleanR = (numChannels == 2 && right != nullptr) ? protectHpfR_.process(inR) : cleanL;

        // Warm 2nd-harmonic (octave-above) psychoacoustic enrichment — NO harsh odd fuzz!
        const float monoLow = harmLp_.process(0.5f * (cleanL + cleanR));
        const float absLow = std::fabs(monoLow);
        envFast_ += (absLow > envFast_ ? fastAtt_ : fastRel_) * (absLow - envFast_);
        envSlow_ += (absLow > envSlow_ ? slowAtt_ : slowRel_) * (absLow - envSlow_);
        const float transientBoost = 1.0f + clampFloat((envFast_ - envSlow_) * 1.8f, 0.0f, 0.55f);

        const float driven = clampFloat(monoLow * drive * transientBoost, -1.25f, 1.25f);
        // True even-order (2nd harmonic) via x^2 with slow DC subtraction + soft warmth
        const float rawEven = driven * driven;
        harmDcState_ = flushDenormal(harmDcState_ + 0.0025f * (rawEven - harmDcState_));
        const float warm2nd = (rawEven - harmDcState_) * 0.95f + 0.35f * fastTanh(driven);
        const float harmonicLayer = harmBp_.process(clampFloat(warm2nd, -0.95f, 0.95f)) * hBlend;

        // Open low-Q sub bloom + punch + 240Hz mud clearing + warm harmonic body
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
