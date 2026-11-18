#include "TestSignalGenerator.h"
#include <cmath>

namespace mx_dsp {

void TestSignalGenerator::prepare(float sampleRate) noexcept {
    sampleRate_ = std::max(8000.0f, sampleRate);
    phase_ = 0.0;
    sweepTimeSec_ = 0.0;
    impulseCounter_ = 0;
}

void TestSignalGenerator::configure(
    TestSignalType type,
    float frequencyHz,
    float amplitudeDb,
    float earBalance
) noexcept {
    if (type != type_) {
        phase_ = 0.0;
        sweepTimeSec_ = 0.0;
        impulseCounter_ = 0;
    }
    type_ = type;
    freqHz_ = clampFloat(frequencyHz, 20.0f, std::min(20000.0f, sampleRate_ * 0.45f));
    amplitudeLin_ = clampFloat(dbToLinear(clampFloat(amplitudeDb, -60.0f, 0.0f)), 0.0f, 1.0f);
    earBalance_ = clampFloat(earBalance, -1.0f, 1.0f);
}

float TestSignalGenerator::nextWhite() noexcept {
    rngState_ ^= rngState_ << 13;
    rngState_ ^= rngState_ >> 17;
    rngState_ ^= rngState_ << 5;
    const int32_t signedVal = static_cast<int32_t>(rngState_);
    return static_cast<float>(signedVal) / 2147483648.0f;
}

void TestSignalGenerator::generate(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!left || numFrames <= 0) return;

    const double invSr = 1.0 / static_cast<double>(sampleRate_);
    const float gainL = (earBalance_ <= 0.0f) ? 1.0f : clampFloat(1.0f - earBalance_, 0.0f, 1.0f);
    const float gainR = (earBalance_ >= 0.0f) ? 1.0f : clampFloat(1.0f + earBalance_, 0.0f, 1.0f);

    for (int i = 0; i < numFrames; ++i) {
        float s = 0.0f;
        switch (type_) {
            case TestSignalType::None:
                s = 0.0f;
                break;

            case TestSignalType::Sine:
            case TestSignalType::DualEarTone: {
                s = static_cast<float>(std::sin(phase_)) * amplitudeLin_;
                phase_ += 2.0 * kPi * static_cast<double>(freqHz_) * invSr;
                if (phase_ >= 2.0 * kPi) phase_ -= 2.0 * kPi;
                break;
            }

            case TestSignalType::LogSweep: {
                // 4-second repeating logarithmic chirp 20 Hz -> 20 kHz
                constexpr double kSweepDur = 4.0;
                constexpr double f0 = 20.0;
                const double f1 = std::min(20000.0, static_cast<double>(sampleRate_) * 0.45);
                const double k = std::pow(f1 / f0, 1.0 / kSweepDur);
                const double instFreq = f0 * std::pow(k, sweepTimeSec_);
                s = static_cast<float>(std::sin(phase_)) * amplitudeLin_;
                phase_ += 2.0 * kPi * instFreq * invSr;
                if (phase_ >= 2.0 * kPi) phase_ -= 2.0 * kPi;
                sweepTimeSec_ += invSr;
                if (sweepTimeSec_ >= kSweepDur) {
                    sweepTimeSec_ -= kSweepDur;
                    phase_ = 0.0;
                }
                break;
            }

            case TestSignalType::WhiteNoise:
                s = nextWhite() * amplitudeLin_ * 0.7f;
                break;

            case TestSignalType::PinkNoise: {
                const float w = nextWhite();
                b0_ = 0.99886f * b0_ + w * 0.0555179f;
                b1_ = 0.99332f * b1_ + w * 0.0750759f;
                b2_ = 0.96900f * b2_ + w * 0.1538520f;
                b3_ = 0.86650f * b3_ + w * 0.3104856f;
                b4_ = 0.55000f * b4_ + w * 0.5329522f;
                b5_ = -0.7616f * b5_ - w * 0.0168980f;
                const float pink = (b0_ + b1_ + b2_ + b3_ + b4_ + b5_ + b6_ + w * 0.5362f) * 0.11f;
                b6_ = w * 0.115926f;
                s = clampFloat(pink * amplitudeLin_, -1.0f, 1.0f);
                break;
            }

            case TestSignalType::Impulse: {
                // Periodic unit impulse once every 0.5s for room/EQ impulse inspection
                const int period = std::max(64, static_cast<int>(sampleRate_ * 0.5f));
                s = (impulseCounter_ == 0) ? amplitudeLin_ : 0.0f;
                impulseCounter_ = (impulseCounter_ + 1) % period;
                break;
            }
        }

        left[i] = s * gainL;
        if (numChannels == 2 && right != nullptr) {
            right[i] = s * gainR;
        }
    }
}

} // namespace mx_dsp
