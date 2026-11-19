#include "ConcertHallReverbModule.h"
#include <cmath>

namespace mx_dsp {

void ConcertHallReverbModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    wetGain_.configure(sampleRate_, 18.0f);
    dryGain_.configure(sampleRate_, 18.0f);
    widthParam_.configure(sampleRate_, 18.0f);

    const float scale = sampleRate_ / 48000.0f;
    apLenL1_ = std::max(16, std::min(kMaxAllPassDelay - 2, static_cast<int>(225 * scale)));
    apLenL2_ = std::max(16, std::min(kMaxAllPassDelay - 2, static_cast<int>(341 * scale)));
    apLenR1_ = std::max(16, std::min(kMaxAllPassDelay - 2, static_cast<int>(247 * scale)));
    apLenR2_ = std::max(16, std::min(kMaxAllPassDelay - 2, static_cast<int>(373 * scale)));
    wetHpL_.configure(FilterShape::HighPass, sampleRate_, 185.0, 0.7071, 0.0);
    wetHpR_.configure(FilterShape::HighPass, sampleRate_, 185.0, 0.7071, 0.0);

    reset();
}

void ConcertHallReverbModule::reset() noexcept {
    preDelayL_.fill(0.0f);
    preDelayR_.fill(0.0f);
    preDelayIdx_ = 0;
    for (int ch = 0; ch < 4; ++ch) {
        fdnBuf_[ch].fill(0.0f);
        fdnIdx_[ch] = 0;
        dampState_[ch] = 0.0f;
    }
    apL1_.fill(0.0f);
    apL2_.fill(0.0f);
    apR1_.fill(0.0f);
    apR2_.fill(0.0f);
    apIdxL1_ = apIdxL2_ = apIdxR1_ = apIdxR2_ = 0;
    wetHpL_.reset();
    wetHpR_.reset();
}

void ConcertHallReverbModule::update(const DspConfig& cfg) noexcept {
    const float wet = clampFloat(cfg.reverbWetLevel, 0.0f, 1.0f);
    enabled_ = cfg.reverbEnabled && !cfg.globalBypass && wet > 0.001f;
    if (!enabled_) return;

    float room = clampFloat(cfg.reverbRoomSize, 0.1f, 1.0f);
    float decaySec = clampFloat(cfg.reverbDecaySec, 0.2f, 6.5f);
    float damping = clampFloat(cfg.reverbDamping, 0.05f, 0.95f);
    float preDelayMs = clampFloat(cfg.reverbPreDelayMs, 0.0f, 80.0f);

    // Subtle acoustic tuning offsets per reverb preset
    switch (static_cast<ReverbPreset>(cfg.reverbPreset)) {
        case ReverbPreset::SmallRoom:
            room = std::min(room, 0.48f);
            erGain_ = 0.34f;
            break;
        case ReverbPreset::Studio:
            room = clampFloat(room * 0.92f, 0.25f, 0.65f);
            erGain_ = 0.30f;
            break;
        case ReverbPreset::ConcertHall:
            erGain_ = 0.25f;
            break;
        case ReverbPreset::LargeHall:
            room = std::max(room, 0.68f);
            erGain_ = 0.22f;
            break;
        case ReverbPreset::Auditorium:
            erGain_ = 0.28f;
            break;
        case ReverbPreset::Cathedral:
            room = std::max(room, 0.85f);
            erGain_ = 0.18f;
            break;
        case ReverbPreset::CinemaHall:
            erGain_ = 0.32f;
            break;
    }

    const float scale = (sampleRate_ / 48000.0f) * (0.45f + room * 0.95f);
    constexpr std::array<int, 4> kBasePrimes = {1499, 1877, 2311, 2857};
    for (int ch = 0; ch < 4; ++ch) {
        fdnLen_[ch] = std::max(32, std::min(kMaxFdnDelay - 2, static_cast<int>(kBasePrimes[ch] * scale)));
    }

    preDelaySamples_ = std::max(1, std::min(kMaxPreDelaySamples - 2, static_cast<int>(preDelayMs * 0.001f * sampleRate_)));

    const float avgDelaySec = static_cast<float>(fdnLen_[1]) / sampleRate_;
    // RT60 feedback formula: g = 10^(-3 * d / RT60)
    feedbackGain_ = clampFloat(std::pow(10.0f, -3.0f * avgDelaySec / std::max(0.25f, decaySec)), 0.25f, 0.92f);
    dampCoeff_ = clampFloat(0.15f + damping * 0.72f, 0.10f, 0.90f);

    wetGain_.setTarget(wet * 0.45f);
    dryGain_.setTarget(clampFloat(cfg.reverbDryLevel, 0.0f, 1.0f));
    widthParam_.setTarget(clampFloat(cfg.reverbWidth, 0.0f, 1.0f));
}

void ConcertHallReverbModule::process(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!enabled_ || numFrames <= 0) return;

    const int erTap1 = std::max(1, static_cast<int>(0.007f * sampleRate_));
    const int erTap2 = std::max(2, static_cast<int>(0.013f * sampleRate_));
    const int erTap3 = std::max(3, static_cast<int>(0.021f * sampleRate_));

    for (int i = 0; i < numFrames; ++i) {
        const float wetG = wetGain_.next();
        const float dryG = dryGain_.next();
        const float width = widthParam_.next();

        const float inL = left[i];
        const float inR = (numChannels == 2 && right != nullptr) ? right[i] : inL;

        // Only send >185 Hz instruments/vocals into reverb so sub-bass stays pure, dry & theater-isolated
        const float sendL = wetHpL_.process(inL);
        const float sendR = wetHpR_.process(inR);

        // Write into pre-delay ring
        preDelayL_[preDelayIdx_] = sendL;
        preDelayR_[preDelayIdx_] = sendR;

        const int pdRead = (preDelayIdx_ - preDelaySamples_ + kMaxPreDelaySamples) % kMaxPreDelaySamples;
        const float pdL = preDelayL_[pdRead];
        const float pdR = preDelayR_[pdRead];

        // Early reflections multi-tap stereo cluster
        const int t1 = (preDelayIdx_ - erTap1 + kMaxPreDelaySamples) % kMaxPreDelaySamples;
        const int t2 = (preDelayIdx_ - erTap2 + kMaxPreDelaySamples) % kMaxPreDelaySamples;
        const int t3 = (preDelayIdx_ - erTap3 + kMaxPreDelaySamples) % kMaxPreDelaySamples;
        const float erL = (preDelayL_[t1] * 0.55f + preDelayR_[t2] * 0.35f + preDelayL_[t3] * 0.25f) * erGain_;
        const float erR = (preDelayR_[t1] * 0.55f + preDelayL_[t2] * 0.35f + preDelayR_[t3] * 0.25f) * erGain_;

        preDelayIdx_ = (preDelayIdx_ + 1) % kMaxPreDelaySamples;

        // Read 4 Hadamard FDN comb channels with 1-pole high-frequency damping
        std::array<float, 4> d{};
        for (int ch = 0; ch < 4; ++ch) {
            const float raw = fdnBuf_[ch][fdnIdx_[ch]];
            dampState_[ch] = flushDenormal(raw * (1.0f - dampCoeff_) + dampState_[ch] * dampCoeff_);
            d[ch] = dampState_[ch] * feedbackGain_;
        }

        // Normalized 4x4 Hadamard orthogonal scattering matrix (multiplied by 0.5 for energy preservation)
        const float h0 = 0.5f * (d[0] + d[1] + d[2] + d[3]);
        const float h1 = 0.5f * (d[0] - d[1] + d[2] - d[3]);
        const float h2 = 0.5f * (d[0] + d[1] - d[2] - d[3]);
        const float h3 = 0.5f * (d[0] - d[1] - d[2] + d[3]);

        const float monoFeed = 0.5f * (pdL + pdR);
        fdnBuf_[0][fdnIdx_[0]] = flushDenormal(h0 + pdL * 0.65f + monoFeed * 0.35f);
        fdnBuf_[1][fdnIdx_[1]] = flushDenormal(h1 + pdR * 0.65f + monoFeed * 0.35f);
        fdnBuf_[2][fdnIdx_[2]] = flushDenormal(h2 + pdL * 0.50f - pdR * 0.25f);
        fdnBuf_[3][fdnIdx_[3]] = flushDenormal(h3 + pdR * 0.50f - pdL * 0.25f);

        for (int ch = 0; ch < 4; ++ch) {
            fdnIdx_[ch] = (fdnIdx_[ch] + 1) % fdnLen_[ch];
        }

        // Stereo mix from FDN + cascade 2 Schroeder all-pass diffusers
        float tailL = 0.5f * (d[0] + d[2]);
        float tailR = 0.5f * (d[1] + d[3]);

        const float apInL1 = tailL;
        const float apBufL1 = apL1_[apIdxL1_];
        const float apOutL1 = -0.5f * apInL1 + apBufL1;
        apL1_[apIdxL1_] = flushDenormal(apInL1 + 0.5f * apBufL1);
        apIdxL1_ = (apIdxL1_ + 1) % apLenL1_;

        const float apInL2 = apOutL1;
        const float apBufL2 = apL2_[apIdxL2_];
        const float apOutL2 = -0.5f * apInL2 + apBufL2;
        apL2_[apIdxL2_] = flushDenormal(apInL2 + 0.5f * apBufL2);
        apIdxL2_ = (apIdxL2_ + 1) % apLenL2_;

        const float apInR1 = tailR;
        const float apBufR1 = apR1_[apIdxR1_];
        const float apOutR1 = -0.5f * apInR1 + apBufR1;
        apR1_[apIdxR1_] = flushDenormal(apInR1 + 0.5f * apBufR1);
        apIdxR1_ = (apIdxR1_ + 1) % apLenR1_;

        const float apInR2 = apOutR1;
        const float apBufR2 = apR2_[apIdxR2_];
        const float apOutR2 = -0.5f * apInR2 + apBufR2;
        apR2_[apIdxR2_] = flushDenormal(apInR2 + 0.5f * apBufR2);
        apIdxR2_ = (apIdxR2_ + 1) % apLenR2_;

        const float wetRawL = apOutL2 + erL;
        const float wetRawR = apOutR2 + erR;

        // Reverb stereo width control
        const float wMid = 0.5f * (wetRawL + wetRawR);
        const float wSide = 0.5f * (wetRawL - wetRawR) * width;

        left[i] = flushDenormal(inL * dryG + (wMid + wSide) * wetG);
        if (numChannels == 2 && right != nullptr) {
            right[i] = flushDenormal(inR * dryG + (wMid - wSide) * wetG);
        }
    }
}

} // namespace mx_dsp
