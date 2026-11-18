#pragma once

#include "DspCommon.h"
#include <cstdint>

namespace mx_dsp {

enum class TestSignalType : int {
    None = 0,
    Sine = 1,
    LogSweep = 2,
    PinkNoise = 3,
    WhiteNoise = 4,
    Impulse = 5,
    DualEarTone = 6
};

class TestSignalGenerator {
public:
    void prepare(float sampleRate) noexcept;
    void configure(
        TestSignalType type,
        float frequencyHz,
        float amplitudeDb,
        float earBalance = 0.0f // -1 = Left only, 0 = Both, +1 = Right only
    ) noexcept;

    void generate(float* left, float* right, int numFrames, int numChannels) noexcept;

private:
    float nextWhite() noexcept;

    float sampleRate_ = 48000.0f;
    TestSignalType type_ = TestSignalType::None;
    float freqHz_ = 1000.0f;
    float amplitudeLin_ = 0.25f;
    float earBalance_ = 0.0f;

    double phase_ = 0.0;
    double sweepTimeSec_ = 0.0;
    int impulseCounter_ = 0;

    // Paul Kellet pink noise filter states
    float b0_ = 0.0f, b1_ = 0.0f, b2_ = 0.0f, b3_ = 0.0f, b4_ = 0.0f, b5_ = 0.0f, b6_ = 0.0f;
    uint32_t rngState_ = 0x12345678u;
};

} // namespace mx_dsp
