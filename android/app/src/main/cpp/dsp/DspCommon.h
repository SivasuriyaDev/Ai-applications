#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

namespace mx_dsp {

constexpr double kPi = 3.14159265358979323846;
constexpr int kNumEqBands = 10;
constexpr int kNumModules = 8;
constexpr int kFreqResponsePoints = 64;
constexpr int kFftSize = 512;
constexpr int kSpectrumBins = kFftSize / 2;

constexpr std::array<float, kNumEqBands> kDefaultEqFreqs = {
    31.0f, 62.0f, 125.0f, 250.0f, 500.0f, 1000.0f, 2000.0f, 4000.0f, 8000.0f, 16000.0f
};

enum class ModuleId : int {
    Eq = 0,
    Bass = 1,
    Tube = 2,
    Spatial = 3,
    Reverb = 4,
    Hearing = 5,
    Compressor = 6,
    Limiter = 7
};

enum class FilterShape : int {
    Peaking = 0,
    LowShelf = 1,
    HighShelf = 2,
    LowPass = 3,
    HighPass = 4,
    BandPass = 5,
    AllPass = 6
};

enum class BassMode : int {
    Natural = 0,
    Deep = 1,
    Punch = 2,
    Warm = 3,
    Studio = 4
};

enum class TubeMode : int {
    Warm = 0,
    Vintage = 1,
    Clean = 2,
    Rich = 3,
    SoftSaturation = 4
};

enum class SpatialMode : int {
    Natural = 0,
    Wide = 1,
    Surround = 2,
    Cinema = 3,
    Immersive = 4
};

enum class ReverbPreset : int {
    SmallRoom = 0,
    Studio = 1,
    ConcertHall = 2,
    LargeHall = 3,
    Auditorium = 4,
    Cathedral = 5,
    CinemaHall = 6
};

enum class CompressorMode : int {
    Gentle = 0,
    Balanced = 1,
    Punchy = 2,
    Loudness = 3,
    NightListening = 4
};

enum class OutputTarget : int {
    Auto = 0,
    Headphones = 1,
    Speakers = 2
};

inline float flushDenormal(float x) noexcept {
    return (std::fabs(x) < 1.0e-24f) ? 0.0f : x;
}

inline float clampFloat(float v, float lo, float hi) noexcept {
    return std::max(lo, std::min(hi, v));
}

inline float dbToLinear(float db) noexcept {
    return std::pow(10.0f, db * 0.05f);
}

inline float linearToDb(float lin) noexcept {
    return 20.0f * std::log10(std::max(1.0e-7f, std::fabs(lin)));
}

inline float fastTanh(float x) noexcept {
    if (x >= 3.5f) return 1.0f;
    if (x <= -3.5f) return -1.0f;
    const float x2 = x * x;
    return x * (27.0f + x2) / (27.0f + 9.0f * x2);
}

struct SmoothedParam {
    float current = 0.0f;
    float target = 0.0f;
    float coeff = 0.01f;

    void reset(float v) noexcept {
        current = v;
        target = v;
    }

    void configure(float sampleRate, float timeMs) noexcept {
        const float samples = std::max(1.0f, (timeMs * 0.001f) * std::max(8000.0f, sampleRate));
        coeff = 1.0f - std::exp(-1.0f / samples);
    }

    void setTarget(float v) noexcept {
        target = v;
    }

    float next() noexcept {
        current += coeff * (target - current);
        current = flushDenormal(current);
        return current;
    }
};

struct BiquadCoeffs {
    double b0 = 1.0;
    double b1 = 0.0;
    double b2 = 0.0;
    double a1 = 0.0;
    double a2 = 0.0;
};

class BiquadFilter {
public:
    void reset() noexcept {
        z1_ = 0.0;
        z2_ = 0.0;
    }

    void setIdentity() noexcept {
        c_ = {1.0, 0.0, 0.0, 0.0, 0.0};
    }

    void setCoeffs(const BiquadCoeffs& c) noexcept {
        c_ = c;
    }

    const BiquadCoeffs& coeffs() const noexcept {
        return c_;
    }

    static BiquadCoeffs computeRbj(
        FilterShape shape,
        double sampleRate,
        double freqHz,
        double q,
        double gainDb
    ) noexcept {
        const double sr = std::max(8000.0, sampleRate);
        const double nyquistLimit = sr * 0.48;
        const double f0 = std::max(10.0, std::min(nyquistLimit, freqHz));
        const double safeQ = std::max(0.1, std::min(18.0, q));

        if ((shape == FilterShape::Peaking || shape == FilterShape::LowShelf || shape == FilterShape::HighShelf) &&
            std::fabs(gainDb) < 0.01) {
            return {1.0, 0.0, 0.0, 0.0, 0.0};
        }

        const double w0 = 2.0 * kPi * f0 / sr;
        const double cosW = std::cos(w0);
        const double sinW = std::sin(w0);
        const double alpha = sinW / (2.0 * safeQ);
        const double A = std::pow(10.0, gainDb / 40.0);

        double b0 = 1.0, b1 = 0.0, b2 = 0.0, a0 = 1.0, a1 = 0.0, a2 = 0.0;

        switch (shape) {
            case FilterShape::Peaking: {
                b0 = 1.0 + alpha * A;
                b1 = -2.0 * cosW;
                b2 = 1.0 - alpha * A;
                a0 = 1.0 + alpha / A;
                a1 = -2.0 * cosW;
                a2 = 1.0 - alpha / A;
                break;
            }
            case FilterShape::LowShelf: {
                const double twoSqrtAAlpha = 2.0 * std::sqrt(A) * (sinW / (2.0 * std::max(0.35, safeQ)));
                b0 = A * ((A + 1.0) - (A - 1.0) * cosW + twoSqrtAAlpha);
                b1 = 2.0 * A * ((A - 1.0) - (A + 1.0) * cosW);
                b2 = A * ((A + 1.0) - (A - 1.0) * cosW - twoSqrtAAlpha);
                a0 = (A + 1.0) + (A - 1.0) * cosW + twoSqrtAAlpha;
                a1 = -2.0 * ((A - 1.0) + (A + 1.0) * cosW);
                a2 = (A + 1.0) + (A - 1.0) * cosW - twoSqrtAAlpha;
                break;
            }
            case FilterShape::HighShelf: {
                const double twoSqrtAAlpha = 2.0 * std::sqrt(A) * (sinW / (2.0 * std::max(0.35, safeQ)));
                b0 = A * ((A + 1.0) + (A - 1.0) * cosW + twoSqrtAAlpha);
                b1 = -2.0 * A * ((A - 1.0) + (A + 1.0) * cosW);
                b2 = A * ((A + 1.0) + (A - 1.0) * cosW - twoSqrtAAlpha);
                a0 = (A + 1.0) - (A - 1.0) * cosW + twoSqrtAAlpha;
                a1 = 2.0 * ((A - 1.0) - (A + 1.0) * cosW);
                a2 = (A + 1.0) - (A - 1.0) * cosW - twoSqrtAAlpha;
                break;
            }
            case FilterShape::LowPass: {
                b0 = (1.0 - cosW) * 0.5;
                b1 = 1.0 - cosW;
                b2 = (1.0 - cosW) * 0.5;
                a0 = 1.0 + alpha;
                a1 = -2.0 * cosW;
                a2 = 1.0 - alpha;
                break;
            }
            case FilterShape::HighPass: {
                b0 = (1.0 + cosW) * 0.5;
                b1 = -(1.0 + cosW);
                b2 = (1.0 + cosW) * 0.5;
                a0 = 1.0 + alpha;
                a1 = -2.0 * cosW;
                a2 = 1.0 - alpha;
                break;
            }
            case FilterShape::BandPass: {
                b0 = alpha;
                b1 = 0.0;
                b2 = -alpha;
                a0 = 1.0 + alpha;
                a1 = -2.0 * cosW;
                a2 = 1.0 - alpha;
                break;
            }
            case FilterShape::AllPass: {
                b0 = 1.0 - alpha;
                b1 = -2.0 * cosW;
                b2 = 1.0 + alpha;
                a0 = 1.0 + alpha;
                a1 = -2.0 * cosW;
                a2 = 1.0 - alpha;
                break;
            }
        }

        const double invA0 = 1.0 / std::max(1.0e-12, a0);
        return {b0 * invA0, b1 * invA0, b2 * invA0, a1 * invA0, a2 * invA0};
    }

    void configure(FilterShape shape, double sampleRate, double freqHz, double q, double gainDb) noexcept {
        c_ = computeRbj(shape, sampleRate, freqHz, q, gainDb);
    }

    // Transposed Direct Form II gives superior numerical stability for floating-point audio
    float process(float x) noexcept {
        const double xd = static_cast<double>(x);
        const double y = c_.b0 * xd + z1_;
        z1_ = c_.b1 * xd - c_.a1 * y + z2_;
        z2_ = c_.b2 * xd - c_.a2 * y;
        if (std::fabs(z1_) < 1.0e-28) z1_ = 0.0;
        if (std::fabs(z2_) < 1.0e-28) z2_ = 0.0;
        return static_cast<float>(y);
    }

    static double magnitudeDb(const BiquadCoeffs& c, double sampleRate, double freqHz) noexcept {
        const double w = 2.0 * kPi * freqHz / std::max(8000.0, sampleRate);
        const double cosW = std::cos(w);
        const double cos2W = std::cos(2.0 * w);
        const double sinW = std::sin(w);
        const double sin2W = std::sin(2.0 * w);

        const double numRe = c.b0 + c.b1 * cosW + c.b2 * cos2W;
        const double numIm = -(c.b1 * sinW + c.b2 * sin2W);
        const double denRe = 1.0 + c.a1 * cosW + c.a2 * cos2W;
        const double denIm = -(c.a1 * sinW + c.a2 * sin2W);

        const double numSq = numRe * numRe + numIm * numIm;
        const double denSq = std::max(1.0e-24, denRe * denRe + denIm * denIm);
        const double mag = std::sqrt(numSq / denSq);
        return 20.0 * std::log10(std::max(1.0e-6, mag));
    }

private:
    BiquadCoeffs c_{};
    double z1_ = 0.0;
    double z2_ = 0.0;
};

struct DspConfig {
    bool globalBypass = false;
    int profileId = 0; // 0..13 Samsung-inspired presets, -1 custom
    float masterInputGainDb = 0.0f;
    float masterOutputGainDb = 0.0f;
    int volumeBoostPercent = 100; // 0..200%
    std::array<int, kNumModules> moduleOrder = {0, 1, 2, 3, 4, 5, 6, 7};

    // Module 1: Multi-Band EQ
    bool eqEnabled = true;
    std::array<float, kNumEqBands> eqFreqsHz = kDefaultEqFreqs;
    std::array<float, kNumEqBands> eqGainsDb = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0};
    std::array<float, kNumEqBands> eqQ = {0.72f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 0.72f};
    std::array<int, kNumEqBands> eqShapes = {1, 0, 0, 0, 0, 0, 0, 0, 0, 2}; // 1=LowShelf, 0=Peaking, 2=HighShelf
    bool eqHpfEnabled = false;
    float eqHpfFreqHz = 24.0f;
    bool eqLpfEnabled = false;
    float eqLpfFreqHz = 19500.0f;

    // Module 2: Bass Enhancement
    bool bassEnabled = true;
    int bassMode = static_cast<int>(BassMode::Natural);
    float bassIntensity = 0.35f;   // 0..1
    float bassFrequencyHz = 72.0f; // 35..140 Hz
    float bassHarmonics = 0.25f;   // 0..1
    float bassSaturation = 0.20f;  // 0..1
    float bassBlend = 0.45f;       // 0..1
    float bassOutputGainDb = 0.0f; // -6..+6 dB
    float subBassLevel = 0.32f;    // 0..1

    // Module 3: Tube Amplifier Simulation
    bool tubeEnabled = false;
    int tubeMode = static_cast<int>(TubeMode::Warm);
    float tubeDrive = 0.35f;         // 0..1
    float tubeBias = 0.14f;          // 0..0.5 (even harmonics asymmetry)
    float tubeHarmonicBlend = 0.45f; // 0..1
    float tubeInputGainDb = 0.0f;
    float tubeOutputGainDb = 0.0f;

    // Module 4: Stereo Surround & Spatial Enhancement
    bool spatialEnabled = true;
    int spatialMode = static_cast<int>(SpatialMode::Surround);
    int outputTarget = static_cast<int>(OutputTarget::Auto);
    int detectedOutput = static_cast<int>(OutputTarget::Headphones);
    float stereoWidth = 1.25f;     // 0.0 .. 2.0 (1.0 = original stereo)
    float centerImage = 1.0f;      // 0.5 .. 1.5
    float sideGain = 1.15f;        // 0.0 .. 2.0
    float phaseDecorrelation = 0.25f; // 0..1
    float spatialIntensity = 0.60f;   // 0..1
    float heightAir = 0.45f;          // 0..1
    float dialogClarity = 0.40f;      // 0..1

    // Module 5: Concert Hall & Reverb
    bool reverbEnabled = false;
    int reverbPreset = static_cast<int>(ReverbPreset::ConcertHall);
    float reverbRoomSize = 0.62f;   // 0..1
    float reverbDecaySec = 1.85f;   // 0.2..6.5 s
    float reverbDamping = 0.48f;    // 0..1
    float reverbPreDelayMs = 18.0f; // 0..80 ms
    float reverbWetLevel = 0.22f;   // 0..1
    float reverbDryLevel = 1.0f;    // 0..1
    float reverbWidth = 0.85f;      // 0..1

    // Module 6: Adaptive Hearing Profile (Independent L/R Ear Calibration)
    bool hearingEnabled = false;
    std::array<float, kNumEqBands> hearingLeftDb = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0};
    std::array<float, kNumEqBands> hearingRightDb = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0};

    // Module 7: Dynamic Range Compressor
    bool compressorEnabled = true;
    int compressorMode = static_cast<int>(CompressorMode::Balanced);
    bool compressorRmsDetection = true;
    float compThresholdDb = -14.0f; // -48..0
    float compRatio = 2.1f;         // 1..12
    float compAttackMs = 18.0f;     // 0.5..100 (preserves kick & bass transients)
    float compReleaseMs = 180.0f;   // 20..1000
    float compKneeDb = 8.0f;        // 0..18
    float compMakeupDb = 1.0f;      // 0..18

    // Module 8: Limiter & Protection
    bool limiterEnabled = true;
    float limiterCeilingDb = -0.3f; // -6..0
    float limiterReleaseMs = 95.0f; // 10..500
    bool limiterSoftClip = true;

    // Module 0: Per-Song Adaptive Frequency Enhancement
    bool adaptiveEnabled = true;
    float adaptiveStrength = 0.72f; // 0..1

    // Theater Subwoofer Separation & Instrument Micro-Clarity (Samsung SoundAlive+ / Atmos style)
    float theaterSubSeparation = 0.78f; // 0..1: LR4 <100Hz dedicated LFE sub isolation + 205Hz air-gap
    float instrumentClarity = 0.72f;    // 0..1: Side-channel instrument air lift + >550Hz micro-transient detail
};

struct AnalysisSnapshot {
    float peakL = 0.0f;
    float peakR = 0.0f;
    float rmsL = 0.0f;
    float rmsR = 0.0f;
    float peakDb = -120.0f;
    float rmsDb = -120.0f;
    float lufsMomentary = -70.0f;
    float stereoCorrelation = 1.0f;
    float dynamicRangeDb = 0.0f;
    float compressorGainReductionDb = 0.0f;
    float thdEstimatePercent = 0.0f;
    uint64_t clipCount = 0;
    std::array<float, kSpectrumBins> spectrumDb{};
    std::array<float, kFreqResponsePoints> eqResponseDb{};
};

// 14 Samsung-inspired acoustic profiles (independently reconstructed & tuned)
DspConfig buildSoundProfileConfig(int profileIndex, const DspConfig* baseConfig = nullptr) noexcept;

} // namespace mx_dsp
