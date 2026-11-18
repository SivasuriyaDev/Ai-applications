#include "BiquadEqModule.h"
#include <cmath>

namespace mx_dsp {

void BiquadEqModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    for (int i = 0; i < kNumEqBands; ++i) {
        smoothedGains_[i].configure(sampleRate_, 14.0f);
        lastCoeffGain_[i] = 999.0f;
        lastCoeffFreq_[i] = 0.0f;
        lastCoeffQ_[i] = 0.0f;
        lastCoeffShape_[i] = -1;
    }
    lastHpfFreq_ = 0.0f;
    lastLpfFreq_ = 0.0f;
    reset();
}

void BiquadEqModule::reset() noexcept {
    for (int i = 0; i < kNumEqBands; ++i) {
        bandsL_[i].reset();
        bandsR_[i].reset();
    }
    hpfL_.reset();
    hpfR_.reset();
    lpfL_.reset();
    lpfR_.reset();
}

void BiquadEqModule::update(const DspConfig& cfg) noexcept {
    enabled_ = cfg.eqEnabled && !cfg.globalBypass;
    hpfEnabled_ = enabled_ && cfg.eqHpfEnabled;
    lpfEnabled_ = enabled_ && cfg.eqLpfEnabled;

    for (int i = 0; i < kNumEqBands; ++i) {
        targetFreqs_[i] = clampFloat(cfg.eqFreqsHz[i], 18.0f, std::min(20000.0f, sampleRate_ * 0.46f));
        targetQ_[i] = clampFloat(cfg.eqQ[i], 0.25f, 12.0f);
        targetShapes_[i] = cfg.eqShapes[i];
        smoothedGains_[i].setTarget(clampFloat(cfg.eqGainsDb[i], -12.0f, 12.0f));
    }

    if (hpfEnabled_) {
        const float f = clampFloat(cfg.eqHpfFreqHz, 15.0f, 400.0f);
        if (std::fabs(f - lastHpfFreq_) > 0.25f) {
            hpfL_.configure(FilterShape::HighPass, sampleRate_, f, 0.7071, 0.0);
            hpfR_.configure(FilterShape::HighPass, sampleRate_, f, 0.7071, 0.0);
            lastHpfFreq_ = f;
        }
    }

    if (lpfEnabled_) {
        const float f = clampFloat(cfg.eqLpfFreqHz, 1500.0f, std::min(22000.0f, sampleRate_ * 0.46f));
        if (std::fabs(f - lastLpfFreq_) > 1.0f) {
            lpfL_.configure(FilterShape::LowPass, sampleRate_, f, 0.7071, 0.0);
            lpfR_.configure(FilterShape::LowPass, sampleRate_, f, 0.7071, 0.0);
            lastLpfFreq_ = f;
        }
    }
}

void BiquadEqModule::process(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!enabled_ || numFrames <= 0) return;

    // Update coefficients per sub-block (32 frames) with smoothed gains to eliminate zipper noise & clicks
    constexpr int kSubBlock = 32;
    int offset = 0;

    while (offset < numFrames) {
        const int chunk = std::min(kSubBlock, numFrames - offset);

        for (int b = 0; b < kNumEqBands; ++b) {
            float g = smoothedGains_[b].current;
            for (int k = 0; k < chunk; ++k) {
                g = smoothedGains_[b].next();
            }

            if (std::fabs(g - lastCoeffGain_[b]) > 0.015f ||
                std::fabs(targetFreqs_[b] - lastCoeffFreq_[b]) > 0.1f ||
                std::fabs(targetQ_[b] - lastCoeffQ_[b]) > 0.005f ||
                targetShapes_[b] != lastCoeffShape_[b]) {
                const FilterShape shape = static_cast<FilterShape>(targetShapes_[b]);
                const BiquadCoeffs c = BiquadFilter::computeRbj(
                    shape,
                    sampleRate_,
                    targetFreqs_[b],
                    targetQ_[b],
                    g
                );
                bandsL_[b].setCoeffs(c);
                bandsR_[b].setCoeffs(c);
                lastCoeffGain_[b] = g;
                lastCoeffFreq_[b] = targetFreqs_[b];
                lastCoeffQ_[b] = targetQ_[b];
                lastCoeffShape_[b] = targetShapes_[b];
            }
        }

        const int end = offset + chunk;
        if (numChannels == 2 && right != nullptr) {
            for (int i = offset; i < end; ++i) {
                float l = left[i];
                float r = right[i];
                if (hpfEnabled_) {
                    l = hpfL_.process(l);
                    r = hpfR_.process(r);
                }
                for (int b = 0; b < kNumEqBands; ++b) {
                    l = bandsL_[b].process(l);
                    r = bandsR_[b].process(r);
                }
                if (lpfEnabled_) {
                    l = lpfL_.process(l);
                    r = lpfR_.process(r);
                }
                left[i] = l;
                right[i] = r;
            }
        } else {
            for (int i = offset; i < end; ++i) {
                float l = left[i];
                if (hpfEnabled_) l = hpfL_.process(l);
                for (int b = 0; b < kNumEqBands; ++b) {
                    l = bandsL_[b].process(l);
                }
                if (lpfEnabled_) l = lpfL_.process(l);
                left[i] = l;
            }
        }

        offset = end;
    }
}

void BiquadEqModule::computeFrequencyResponse(
    const DspConfig& cfg,
    float* outDb,
    int numPoints,
    float minFreqHz,
    float maxFreqHz
) const noexcept {
    if (!outDb || numPoints <= 0) return;

    std::array<BiquadCoeffs, kNumEqBands> bandCoeffs{};
    for (int b = 0; b < kNumEqBands; ++b) {
        const float f = clampFloat(cfg.eqFreqsHz[b], 18.0f, std::min(20000.0f, sampleRate_ * 0.46f));
        const float q = clampFloat(cfg.eqQ[b], 0.25f, 12.0f);
        const float g = cfg.eqEnabled ? clampFloat(cfg.eqGainsDb[b], -12.0f, 12.0f) : 0.0f;
        bandCoeffs[b] = BiquadFilter::computeRbj(
            static_cast<FilterShape>(cfg.eqShapes[b]),
            sampleRate_,
            f,
            q,
            g
        );
    }

    const BiquadCoeffs hpf = (cfg.eqEnabled && cfg.eqHpfEnabled)
        ? BiquadFilter::computeRbj(FilterShape::HighPass, sampleRate_, clampFloat(cfg.eqHpfFreqHz, 15.0f, 400.0f), 0.7071, 0.0)
        : BiquadCoeffs{};
    const BiquadCoeffs lpf = (cfg.eqEnabled && cfg.eqLpfEnabled)
        ? BiquadFilter::computeRbj(FilterShape::LowPass, sampleRate_, clampFloat(cfg.eqLpfFreqHz, 1500.0f, std::min(22000.0f, sampleRate_ * 0.46f)), 0.7071, 0.0)
        : BiquadCoeffs{};

    const double logMin = std::log10(std::max(10.0f, minFreqHz));
    const double logMax = std::log10(std::max(minFreqHz + 1.0f, maxFreqHz));

    for (int p = 0; p < numPoints; ++p) {
        const double t = (numPoints > 1) ? static_cast<double>(p) / (numPoints - 1) : 0.0;
        const double freq = std::pow(10.0, logMin + t * (logMax - logMin));
        double totalDb = 0.0;
        if (cfg.eqEnabled && !cfg.globalBypass) {
            for (int b = 0; b < kNumEqBands; ++b) {
                totalDb += BiquadFilter::magnitudeDb(bandCoeffs[b], sampleRate_, freq);
            }
            if (cfg.eqHpfEnabled) totalDb += BiquadFilter::magnitudeDb(hpf, sampleRate_, freq);
            if (cfg.eqLpfEnabled) totalDb += BiquadFilter::magnitudeDb(lpf, sampleRate_, freq);
        }
        outDb[p] = static_cast<float>(totalDb);
    }
}

} // namespace mx_dsp
