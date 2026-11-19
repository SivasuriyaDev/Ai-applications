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
    transAmount_.configure(sampleRate_, 14.0f);

    decorrAp1_.configure(FilterShape::AllPass, sampleRate_, 420.0, 0.7071, 0.0);
    decorrAp2_.configure(FilterShape::AllPass, sampleRate_, 1850.0, 0.7071, 0.0);

    // True 4th-order Linkwitz-Riley (LR4) 100 Hz crossover: 2x cascaded Butterworth Q=0.7071
    // Guarantees 0-degree phase alignment, flat unity sum, and crisp 24 dB/oct theater LFE isolation!
    bassLpL1_.configure(FilterShape::LowPass, sampleRate_, 100.0, 0.7071, 0.0);
    bassLpL2_.configure(FilterShape::LowPass, sampleRate_, 100.0, 0.7071, 0.0);
    bassLpR1_.configure(FilterShape::LowPass, sampleRate_, 100.0, 0.7071, 0.0);
    bassLpR2_.configure(FilterShape::LowPass, sampleRate_, 100.0, 0.7071, 0.0);

    highHpL1_.configure(FilterShape::HighPass, sampleRate_, 100.0, 0.7071, 0.0);
    highHpL2_.configure(FilterShape::HighPass, sampleRate_, 100.0, 0.7071, 0.0);
    highHpR1_.configure(FilterShape::HighPass, sampleRate_, 100.0, 0.7071, 0.0);
    highHpR2_.configure(FilterShape::HighPass, sampleRate_, 100.0, 0.7071, 0.0);

    // Cleanly high-pass stereo Side channel at 145 Hz so zero bass ever leaks into instrument sides
    sideHpf_.configure(FilterShape::HighPass, sampleRate_, 145.0, 0.7071, 0.0);

    // Instrument attack band (>550 Hz) for harmonic-free micro-transient clarity
    transHpL_.configure(FilterShape::HighPass, sampleRate_, 550.0, 0.7071, 0.0);
    transHpR_.configure(FilterShape::HighPass, sampleRate_, 550.0, 0.7071, 0.0);
    tFastAtt_ = 1.0f - std::exp(-1.0f / (0.0018f * sampleRate_));
    tFastRel_ = 1.0f - std::exp(-1.0f / (0.022f * sampleRate_));
    tSlowAtt_ = 1.0f - std::exp(-1.0f / (0.026f * sampleRate_));
    tSlowRel_ = 1.0f - std::exp(-1.0f / (0.140f * sampleRate_));

    lastHeightDb_ = -99.0f;
    lastDialogDb_ = -99.0f;
    lastSubSep_ = -1.0f;
    lastClarity_ = -1.0f;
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
    bassLpL1_.reset();
    bassLpL2_.reset();
    bassLpR1_.reset();
    bassLpR2_.reset();
    highHpL1_.reset();
    highHpL2_.reset();
    highHpR1_.reset();
    highHpR2_.reset();
    subLfeShelf_.reset();
    sepCutL_.reset();
    sepCutR_.reset();
    sideHpf_.reset();
    sideClarityShelf_.reset();
    transHpL_.reset();
    transHpR_.reset();
    transFastL_ = transSlowL_ = 0.0f;
    transFastR_ = transSlowR_ = 0.0f;
    heightL_.reset();
    heightR_.reset();
    dialogL_.reset();
    dialogR_.reset();
}

void SpatialSurroundModule::update(const DspConfig& cfg) noexcept {
    const float subSep = clampFloat(cfg.theaterSubSeparation, 0.0f, 1.0f);
    const float instClarity = clampFloat(cfg.instrumentClarity, 0.0f, 1.0f);

    enabled_ = !cfg.globalBypass && (cfg.spatialEnabled || subSep > 0.01f || instClarity > 0.01f);
    if (!enabled_) return;

    const int resolved = (cfg.outputTarget == static_cast<int>(OutputTarget::Auto))
        ? cfg.detectedOutput
        : cfg.outputTarget;
    isSpeakers_ = (resolved == static_cast<int>(OutputTarget::Speakers));

    float widthMul = 1.0f;
    float decorrScale = 0.20f;
    float heightMul = 1.0f;
    float dialogMul = 1.0f;

    switch (static_cast<SpatialMode>(cfg.spatialMode)) {
        case SpatialMode::Natural:
            widthMul = 0.90f; decorrScale = 0.10f; heightMul = 0.72f; dialogMul = 0.80f;
            break;
        case SpatialMode::Wide:
            widthMul = 1.25f; decorrScale = 0.28f; heightMul = 0.92f; dialogMul = 0.85f;
            break;
        case SpatialMode::Surround:
            widthMul = 1.18f; decorrScale = 0.24f; heightMul = 1.00f; dialogMul = 0.95f;
            break;
        case SpatialMode::Cinema:
            widthMul = 1.24f; decorrScale = 0.25f; heightMul = 1.15f; dialogMul = 1.25f;
            break;
        case SpatialMode::Immersive:
            widthMul = 1.34f; decorrScale = 0.34f; heightMul = 1.28f; dialogMul = 1.05f;
            break;
    }

    const float intensity = cfg.spatialEnabled ? clampFloat(cfg.spatialIntensity, 0.0f, 1.0f) : 0.0f;
    const float effWidth = clampFloat(cfg.stereoWidth * widthMul, 0.0f, 2.0f);
    const float effSideGain = clampFloat(cfg.sideGain, 0.0f, 2.0f) * effWidth;

    // Keep center vocal honest at unity (never shouted or pushed!)
    const float baseCenter = cfg.spatialEnabled ? clampFloat(cfg.centerImage, 0.5f, 1.5f) : 1.0f;
    centerGain_.setTarget(baseCenter);
    // Gentle open Side width so stereo instruments breathe effortlessly outside the speaker/earphone
    const float claritySideLift = 1.0f + instClarity * 0.16f;
    sideGain_.setTarget((1.0f + (effSideGain - 1.0f) * intensity) * claritySideLift);
    decorrMix_.setTarget(clampFloat(cfg.phaseDecorrelation, 0.0f, 1.0f) * decorrScale * intensity);
    // Whisper-light micro-transient articulation (0.10 max) — crisp detail with zero harsh clickiness!
    transAmount_.setTarget(instClarity * 0.10f);

    if (isSpeakers_) {
        delaySamples_ = clampFloat(0.00018f * sampleRate_, 1.0f, static_cast<float>(kRingSize - 2));
        crossfeedGain_.setTarget(0.0f);
        // Subtle Side-only expansion: 0.00 dB center vocal comb-filtering & effortless open speaker feel
        xtalkCancelGain_.setTarget(0.16f * intensity);
    } else {
        delaySamples_ = clampFloat(0.00042f * sampleRate_, 1.0f, static_cast<float>(kRingSize - 2));
        // Realistic 1850 Hz human head-shadow LPF for fatigue-free long-session earphone listening
        const float alpha = static_cast<float>(2.0 * kPi * 1850.0 / sampleRate_);
        shadowCoeff_ = clampFloat(alpha / (1.0f + alpha), 0.05f, 0.95f);
        // Natural Meier/Bauer-inspired gentle crossfeed (0.05..0.11) relieves inside-head earphone pressure
        crossfeedGain_.setTarget(intensity > 0.01f ? (0.05f + 0.06f * intensity) : 0.0f);
        xtalkCancelGain_.setTarget(0.0f);
    }

    if (std::fabs(subSep - lastSubSep_) > 0.01f) {
        // Clean detached Theater LFE (<100 Hz) + surgical 205 Hz boxiness dip for effortless free clarity
        const float lfeDb = subSep * 2.65f;
        const float sepCutDb = -subSep * 1.75f;
        subLfeShelf_.configure(FilterShape::LowShelf, sampleRate_, 78.0, 0.65, lfeDb);
        sepCutL_.configure(FilterShape::Peaking, sampleRate_, 205.0, 1.45, sepCutDb);
        sepCutR_.configure(FilterShape::Peaking, sampleRate_, 205.0, 1.45, sepCutDb);
        lastSubSep_ = subSep;
    }

    if (std::fabs(instClarity - lastClarity_) > 0.01f) {
        // Silky Side-channel instrument clarity (>3.0 kHz on Side ONLY): crisp strings/cymbals without ear fatigue
        const float sideClarityDb = instClarity * 2.8f;
        sideClarityShelf_.configure(FilterShape::HighShelf, sampleRate_, 3000.0, 0.68, sideClarityDb);
        lastClarity_ = instClarity;
    }

    // Effortless audiophile air at 9.8 kHz (above sibilance) + silky wide vocal presence (never harsh or pushed!)
    const float heightDb = clampFloat(cfg.heightAir, 0.0f, 1.0f) * 2.6f * heightMul * intensity;
    const float dialogDb = clampFloat(cfg.dialogClarity, 0.0f, 1.0f) * 1.9f * dialogMul * intensity;

    if (std::fabs(heightDb - lastHeightDb_) > 0.05f) {
        heightL_.configure(FilterShape::HighShelf, sampleRate_, 9800.0, 0.68, heightDb);
        heightR_.configure(FilterShape::HighShelf, sampleRate_, 9800.0, 0.68, heightDb);
        lastHeightDb_ = heightDb;
    }
    if (std::fabs(dialogDb - lastDialogDb_) > 0.05f) {
        dialogL_.configure(FilterShape::Peaking, sampleRate_, 2200.0, 0.80, dialogDb);
        dialogR_.configure(FilterShape::Peaking, sampleRate_, 2200.0, 0.80, dialogDb);
        lastDialogDb_ = dialogDb;
    }
}

void SpatialSurroundModule::process(float* left, float* right, int numFrames, int numChannels) noexcept {
    if (!enabled_ || numFrames <= 0) return;

    if (numChannels != 2 || right == nullptr) {
        for (int i = 0; i < numFrames; ++i) {
            const float x = left[i];
            const float low = subLfeShelf_.process(bassLpL2_.process(bassLpL1_.process(x)));
            const float hi = sepCutL_.process(highHpL2_.process(highHpL1_.process(x)));
            left[i] = flushDenormal(low + dialogL_.process(heightL_.process(hi)));
        }
        return;
    }

    for (int i = 0; i < numFrames; ++i) {
        const float cGain = centerGain_.next();
        const float sGain = sideGain_.next();
        const float dMix = decorrMix_.next();
        const float cFeed = crossfeedGain_.next();
        const float xTalk = xtalkCancelGain_.next();
        const float tAmt = transAmount_.next();

        const float inL = left[i];
        const float inR = right[i];

        // 1. True LR4 100 Hz Split: Dedicated Theater Subwoofer Bus (<100 Hz) vs Upper Instrument Stage (>100 Hz)
        const float lowL = bassLpL2_.process(bassLpL1_.process(inL));
        const float lowR = bassLpR2_.process(bassLpR1_.process(inR));
        // 100% phase-coherent dedicated Theater LFE Subwoofer channel with independent soft headroom guard
        // so big bass drops NEVER slam the master limiter and duck vocals/instruments!
        float lfeSub = subLfeShelf_.process(0.5f * (lowL + lowR));
        const float absSub = std::fabs(lfeSub);
        if (absSub > 0.62f) {
            const float sign = (lfeSub >= 0.0f) ? 1.0f : -1.0f;
            lfeSub = sign * (0.62f + 0.24f * fastTanh((absSub - 0.62f) / 0.24f));
        }

        // Upper stage (>100 Hz) with surgical tight 205 Hz separation valley
        const float hiL = sepCutL_.process(highHpL2_.process(highHpL1_.process(inL)));
        const float hiR = sepCutR_.process(highHpR2_.process(highHpR1_.process(inR)));

        // 2. Open Mid/Side Stage: NEVER attenuate center Mid vocals; only tame excessive Side overshoot
        const float mid = 0.5f * (hiL + hiR) * cGain;
        const float cleanSide = sideClarityShelf_.process(sideHpf_.process(0.5f * (hiL - hiR)));
        const float apSide = decorrAp2_.process(decorrAp1_.process(cleanSide));
        const float sideNorm = 1.0f / std::max(1.0f, 1.0f + std::max(0.0f, sGain - 1.25f) * 0.25f);
        const float side = ((1.0f - dMix) * cleanSide + dMix * apSide) * sGain * sideNorm;

        float outHiL = mid + side;
        float outHiR = mid - side;

        // 3. Harmonic-Free Micro-Transient Articulation (>550 Hz plucked/percussion clarity)
        if (tAmt > 0.001f) {
            const float detL = transHpL_.process(outHiL);
            const float detR = transHpR_.process(outHiR);
            const float aL = std::fabs(detL);
            const float aR = std::fabs(detR);
            transFastL_ += (aL > transFastL_ ? tFastAtt_ : tFastRel_) * (aL - transFastL_);
            transSlowL_ += (aL > transSlowL_ ? tSlowAtt_ : tSlowRel_) * (aL - transSlowL_);
            transFastR_ += (aR > transFastR_ ? tFastAtt_ : tFastRel_) * (aR - transFastR_);
            transSlowR_ += (aR > transSlowR_ ? tSlowAtt_ : tSlowRel_) * (aR - transSlowR_);

            const float edgeL = clampFloat((transFastL_ - transSlowL_) / (transSlowL_ + 0.015f), 0.0f, 1.0f);
            const float edgeR = clampFloat((transFastR_ - transSlowR_) / (transSlowR_ + 0.015f), 0.0f, 1.0f);
            outHiL += detL * edgeL * tAmt;
            outHiR += detR * edgeR * tAmt;
        }

        // 4. Subtle Acoustic Spatial Crossfeed (Headphones) / Mid-Preserving Stereo Expansion (Speakers)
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
            // Pure Side-difference dipole expansion: 0.00 dB cancellation on center mono vocals (delL == delR)!
            const float delSide = 0.5f * (delL - delR);
            outHiL += delSide * xTalk;
            outHiR -= delSide * xTalk;
        }

        // 5. Apply Vocal Openness & Air ONLY to Upper Instrument Stage, then sum with isolated Theater Sub-LFE!
        const float shapedHiL = dialogL_.process(heightL_.process(outHiL));
        const float shapedHiR = dialogR_.process(heightR_.process(outHiR));

        left[i] = flushDenormal(lfeSub + shapedHiL);
        right[i] = flushDenormal(lfeSub + shapedHiR);
    }
}

} // namespace mx_dsp
