#include "AudioAnalyzerModule.h"
#include <cmath>

namespace mx_dsp {

void AudioAnalyzerModule::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    // ITU-R BS.1770 inspired K-weighting filters (4dB shelf @ 1.5kHz + 38Hz HPF)
    kWeightShelfL_.configure(FilterShape::HighShelf, sampleRate_, 1500.0, 0.7071, 4.0);
    kWeightShelfR_.configure(FilterShape::HighShelf, sampleRate_, 1500.0, 0.7071, 4.0);
    kWeightHpfL_.configure(FilterShape::HighPass, sampleRate_, 38.0, 0.5, 0.0);
    kWeightHpfR_.configure(FilterShape::HighPass, sampleRate_, 38.0, 0.5, 0.0);

    for (int n = 0; n < kFftSize; ++n) {
        hannWindow_[n] = 0.5f * (1.0f - std::cos(static_cast<float>(2.0 * kPi * n / (kFftSize - 1))));
    }
    reset();
}

void AudioAnalyzerModule::reset() noexcept {
    ringMono_.fill(0.0f);
    ringIdx_ = 0;
    kWeightShelfL_.reset();
    kWeightShelfR_.reset();
    kWeightHpfL_.reset();
    kWeightHpfR_.reset();
    peakHoldL_ = 0.0f;
    peakHoldR_ = 0.0f;
    rmsAccL_ = 0.0f;
    rmsAccR_ = 0.0f;
    kWeightMeanSq_ = 0.0f;
    corrNum_ = 0.0f;
    corrDenL_ = 1.0e-9f;
    corrDenR_ = 1.0e-9f;
}

void AudioAnalyzerModule::pushSamples(
    const float* left,
    const float* right,
    int numFrames,
    int numChannels
) noexcept {
    if (!left || numFrames <= 0) return;

    const float rmsAlpha = 0.0045f;
    const float peakDecay = 0.9992f;
    const float kAlpha = 0.0025f;

    for (int i = 0; i < numFrames; ++i) {
        const float l = left[i];
        const float r = (numChannels == 2 && right != nullptr) ? right[i] : l;
        const float mono = 0.5f * (l + r);

        ringMono_[ringIdx_] = mono;
        ringIdx_ = (ringIdx_ + 1) % kFftSize;

        peakHoldL_ = std::max(std::fabs(l), peakHoldL_ * peakDecay);
        peakHoldR_ = std::max(std::fabs(r), peakHoldR_ * peakDecay);

        rmsAccL_ = flushDenormal(rmsAccL_ + rmsAlpha * (l * l - rmsAccL_));
        rmsAccR_ = flushDenormal(rmsAccR_ + rmsAlpha * (r * r - rmsAccR_));

        const float kl = kWeightHpfL_.process(kWeightShelfL_.process(l));
        const float kr = kWeightHpfR_.process(kWeightShelfR_.process(r));
        const float kEnergy = kl * kl + kr * kr;
        kWeightMeanSq_ = flushDenormal(kWeightMeanSq_ + kAlpha * (kEnergy - kWeightMeanSq_));

        corrNum_ = flushDenormal(corrNum_ + rmsAlpha * (l * r - corrNum_));
        corrDenL_ = std::max(1.0e-9f, corrDenL_ + rmsAlpha * (l * l - corrDenL_));
        corrDenR_ = std::max(1.0e-9f, corrDenR_ + rmsAlpha * (r * r - corrDenR_));
    }
}

AnalysisSnapshot AudioAnalyzerModule::buildSnapshot(
    float compGainReductionDb,
    uint64_t clipCount,
    const std::array<float, kFreqResponsePoints>& eqResponseDb
) const noexcept {
    AnalysisSnapshot snap{};
    snap.peakL = peakHoldL_;
    snap.peakR = peakHoldR_;
    snap.rmsL = std::sqrt(std::max(0.0f, rmsAccL_));
    snap.rmsR = std::sqrt(std::max(0.0f, rmsAccR_));

    const float maxPeak = std::max(snap.peakL, snap.peakR);
    const float avgRms = std::sqrt(std::max(1.0e-12f, 0.5f * (rmsAccL_ + rmsAccR_)));
    snap.peakDb = linearToDb(maxPeak);
    snap.rmsDb = linearToDb(avgRms);
    snap.dynamicRangeDb = clampFloat(snap.peakDb - snap.rmsDb, 0.0f, 48.0f);
    snap.lufsMomentary = clampFloat(-0.691f + 10.0f * std::log10(std::max(1.0e-10f, kWeightMeanSq_)), -70.0f, 0.0f);

    const float denom = std::sqrt(corrDenL_ * corrDenR_);
    snap.stereoCorrelation = (denom > 1.0e-7f) ? clampFloat(corrNum_ / denom, -1.0f, 1.0f) : 1.0f;
    snap.compressorGainReductionDb = compGainReductionDb;
    snap.clipCount = clipCount;
    snap.eqResponseDb = eqResponseDb;

    // Iterative Cooley-Tukey Radix-2 FFT (stack-only arrays, zero heap allocations)
    std::array<float, kFftSize> re{};
    std::array<float, kFftSize> im{};

    for (int i = 0; i < kFftSize; ++i) {
        const int srcIdx = (ringIdx_ + i) % kFftSize;
        re[i] = ringMono_[srcIdx] * hannWindow_[i];
    }

    // Bit-reversal permutation
    int j = 0;
    for (int i = 0; i < kFftSize; ++i) {
        if (i < j) {
            std::swap(re[i], re[j]);
            std::swap(im[i], im[j]);
        }
        int m = kFftSize >> 1;
        while (m >= 1 && j >= m) {
            j -= m;
            m >>= 1;
        }
        j += m;
    }

    // Butterfly stages
    for (int step = 1; step < kFftSize; step <<= 1) {
        const int halfStep = step;
        const double angleStep = -kPi / static_cast<double>(halfStep);
        for (int group = 0; group < halfStep; ++group) {
            const float wr = static_cast<float>(std::cos(group * angleStep));
            const float wi = static_cast<float>(std::sin(group * angleStep));
            for (int pair = group; pair < kFftSize; pair += (step << 1)) {
                const int match = pair + halfStep;
                const float tr = wr * re[match] - wi * im[match];
                const float ti = wr * im[match] + wi * re[match];
                re[match] = re[pair] - tr;
                im[match] = im[pair] - ti;
                re[pair] += tr;
                im[pair] += ti;
            }
        }
    }

    // Compute bin dBFS + approximate THD on dominant fundamental tone
    const float invNorm = 2.0f / (static_cast<float>(kFftSize) * 0.5f); // Compensate Hann coherent gain
    int fundBin = 2;
    float fundMagSq = 0.0f;
    std::array<float, kSpectrumBins> magSq{};

    for (int k = 0; k < kSpectrumBins; ++k) {
        const float rScaled = re[k] * invNorm;
        const float iScaled = im[k] * invNorm;
        const float m2 = rScaled * rScaled + iScaled * iScaled;
        magSq[k] = m2;
        snap.spectrumDb[k] = clampFloat(10.0f * std::log10(std::max(1.0e-12f, m2)), -110.0f, 6.0f);
        if (k >= 2 && k < kSpectrumBins / 3 && m2 > fundMagSq) {
            fundMagSq = m2;
            fundBin = k;
        }
    }

    if (fundMagSq > 1.0e-6f) {
        float harmSumSq = 0.0f;
        for (int h = 2; h <= 5; ++h) {
            const int targetBin = fundBin * h;
            if (targetBin + 1 < kSpectrumBins) {
                const float peakHarm = std::max(
                    magSq[targetBin],
                    std::max(magSq[targetBin - 1], magSq[targetBin + 1])
                );
                harmSumSq += peakHarm;
            }
        }
        snap.thdEstimatePercent = clampFloat(100.0f * std::sqrt(harmSumSq / fundMagSq), 0.0f, 100.0f);
    } else {
        snap.thdEstimatePercent = 0.0f;
    }

    return snap;
}

} // namespace mx_dsp
