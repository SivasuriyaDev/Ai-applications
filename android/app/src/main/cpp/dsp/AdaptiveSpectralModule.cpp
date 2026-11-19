#include "AdaptiveSpectralModule.h"
#include <cmath>

namespace mx_dsp {

void AdaptiveSpectralModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);

    // ~1.25s RMS integration window for smooth, musical per-song adaptation (zero pumping)
    envCoeff_ = 1.0f - std::exp(-1.0f / (1.25f * sampleRate_));
    updateIntervalSamples_ = std::max(128, static_cast<int>(sampleRate_ * 0.012f));

    // Configure 4 perceptual analysis bands
    detBassLp_.configure(FilterShape::LowPass, sampleRate_, 155.0, 0.7071, 0.0);
    detMudBp_.configure(FilterShape::BandPass, sampleRate_, 260.0, 0.85, 0.0);
    detVocalBp_.configure(FilterShape::BandPass, sampleRate_, 2200.0, 0.80, 0.0);
    detAirHp_.configure(FilterShape::HighPass, sampleRate_, 6500.0, 0.7071, 0.0);

    reset();
}

void AdaptiveSpectralModule::reset() noexcept {
    detBassLp_.reset();
    detMudBp_.reset();
    detVocalBp_.reset();
    detAirHp_.reset();

    envTotalSq_ = 1.0e-7f;
    envBassSq_ = 1.0e-7f;
    envMudSq_ = 1.0e-7f;
    envVocalSq_ = 1.0e-7f;
    envAirSq_ = 1.0e-7f;

    curBassDb_ = 0.0f;
    curMudDb_ = 0.0f;
    curVocalDb_ = 0.0f;
    curAirDb_ = 0.0f;
    updateCountdown_ = 0;

    bassShelfL_.setIdentity();
    bassShelfR_.setIdentity();
    mudPeakL_.setIdentity();
    mudPeakR_.setIdentity();
    vocalPeakL_.setIdentity();
    vocalPeakR_.setIdentity();
    airShelfL_.setIdentity();
    airShelfR_.setIdentity();

    bassShelfL_.reset();
    bassShelfR_.reset();
    mudPeakL_.reset();
    mudPeakR_.reset();
    vocalPeakL_.reset();
    vocalPeakR_.reset();
    airShelfL_.reset();
    airShelfR_.reset();
}

void AdaptiveSpectralModule::update(const DspConfig& cfg) noexcept {
    enabled_ = cfg.adaptiveEnabled && !cfg.globalBypass && cfg.adaptiveStrength > 0.01f;
    strength_ = clampFloat(cfg.adaptiveStrength, 0.0f, 1.0f);
    if (!enabled_) {
        curBassDb_ = 0.0f;
        curMudDb_ = 0.0f;
        curVocalDb_ = 0.0f;
        curAirDb_ = 0.0f;
        bassShelfL_.setIdentity();
        bassShelfR_.setIdentity();
        mudPeakL_.setIdentity();
        mudPeakR_.setIdentity();
        vocalPeakL_.setIdentity();
        vocalPeakR_.setIdentity();
        airShelfL_.setIdentity();
        airShelfR_.setIdentity();
    }
}

void AdaptiveSpectralModule::updateAdaptiveFilters() noexcept {
    const float totalDb = 10.0f * std::log10(std::max(1.0e-10f, envTotalSq_));

    // Only adapt on real program signal (> -52 dBFS); gently return toward neutral during silence
    float targetBass = 0.0f;
    float targetMud = 0.0f;
    float targetVocal = 0.0f;
    float targetAir = 0.0f;

    if (totalDb > -52.0f) {
        const float bassRel = 10.0f * std::log10(std::max(1.0e-10f, envBassSq_)) - totalDb;
        const float mudRel = 10.0f * std::log10(std::max(1.0e-10f, envMudSq_)) - totalDb;
        const float vocalRel = 10.0f * std::log10(std::max(1.0e-10f, envVocalSq_)) - totalDb;
        const float airRel = 10.0f * std::log10(std::max(1.0e-10f, envAirSq_)) - totalDb;

        // Reference spectral balance for open, rich modern mastering:
        //  - Bass (<155 Hz): ~ -3.5 dB below fullband RMS
        //  - Mud (260 Hz BP): ~ -11.5 dB below fullband RMS
        //  - Vocal (2.2 kHz BP): ~ -10.5 dB below fullband RMS
        //  - Air (>6.5 kHz HP): ~ -15.5 dB below fullband RMS
        const float bassErr = (-3.5f) - bassRel;
        const float mudExcess = mudRel - (-11.5f);
        const float vocalErr = (-10.5f) - vocalRel;
        const float airErr = (-15.5f) - airRel;

        // Thin songs get rich open sub lift (+4.5 dB); already bass-heavy songs back off (-2.8 dB)
        // so bass never chokes, booms, or clips!
        targetBass = clampFloat(bassErr * 0.42f * strength_, -2.8f, 4.5f);

        // Muddy/boomy low-mids get cleaned automatically (-3.6 dB max); thin low-mids get subtle +1.0 dB warmth
        targetMud = clampFloat(-mudExcess * 0.36f * strength_, -3.6f, 1.0f);

        // Recessed vocals get gentle clarity (+2.8 dB); shouty mids get tamed (-2.2 dB)
        targetVocal = clampFloat(vocalErr * 0.30f * strength_, -2.2f, 2.8f);

        // Dull recordings get open silky air (+3.5 dB); harsh bright tracks ease down (-2.2 dB)
        targetAir = clampFloat(airErr * 0.28f * strength_, -2.2f, 3.5f);
    }

    // Smooth gain slewing per ~12ms update (~0.35s glide, zero zipper noise)
    constexpr float kGlide = 0.085f;
    curBassDb_ += kGlide * (targetBass - curBassDb_);
    curMudDb_ += kGlide * (targetMud - curMudDb_);
    curVocalDb_ += kGlide * (targetVocal - curVocalDb_);
    curAirDb_ += kGlide * (targetAir - curAirDb_);

    const auto cBass = BiquadFilter::computeRbj(FilterShape::LowShelf, sampleRate_, 68.0, 0.62, curBassDb_);
    const auto cMud = BiquadFilter::computeRbj(FilterShape::Peaking, sampleRate_, 250.0, 1.15, curMudDb_);
    const auto cVocal = BiquadFilter::computeRbj(FilterShape::Peaking, sampleRate_, 2500.0, 1.10, curVocalDb_);
    const auto cAir = BiquadFilter::computeRbj(FilterShape::HighShelf, sampleRate_, 9200.0, 0.70, curAirDb_);

    bassShelfL_.setCoeffs(cBass);
    bassShelfR_.setCoeffs(cBass);
    mudPeakL_.setCoeffs(cMud);
    mudPeakR_.setCoeffs(cMud);
    vocalPeakL_.setCoeffs(cVocal);
    vocalPeakR_.setCoeffs(cVocal);
    airShelfL_.setCoeffs(cAir);
    airShelfR_.setCoeffs(cAir);
}

void AdaptiveSpectralModule::process(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!enabled_ || numFrames <= 0) return;

    for (int i = 0; i < numFrames; ++i) {
        const float inL = left[i];
        const float inR = (numChannels == 2 && right != nullptr) ? right[i] : inL;
        const float mono = 0.5f * (inL + inR);

        // Measure raw song spectral energy BEFORE applying adaptive filters (zero feedback!)
        const float b = detBassLp_.process(mono);
        const float m = detMudBp_.process(mono);
        const float v = detVocalBp_.process(mono);
        const float a = detAirHp_.process(mono);

        envTotalSq_ = flushDenormal(envTotalSq_ + envCoeff_ * (mono * mono - envTotalSq_));
        envBassSq_ = flushDenormal(envBassSq_ + envCoeff_ * (b * b - envBassSq_));
        envMudSq_ = flushDenormal(envMudSq_ + envCoeff_ * (m * m - envMudSq_));
        envVocalSq_ = flushDenormal(envVocalSq_ + envCoeff_ * (v * v - envVocalSq_));
        envAirSq_ = flushDenormal(envAirSq_ + envCoeff_ * (a * a - envAirSq_));

        if (--updateCountdown_ <= 0) {
            updateCountdown_ = updateIntervalSamples_;
            updateAdaptiveFilters();
        }

        // Apply smooth per-song adaptive contour
        float outL = airShelfL_.process(vocalPeakL_.process(mudPeakL_.process(bassShelfL_.process(inL))));
        left[i] = flushDenormal(outL);

        if (numChannels == 2 && right != nullptr) {
            float outR = airShelfR_.process(vocalPeakR_.process(mudPeakR_.process(bassShelfR_.process(inR))));
            right[i] = flushDenormal(outR);
        }
    }
}

} // namespace mx_dsp
