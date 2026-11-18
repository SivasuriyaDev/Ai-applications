# MX Studio Audio DSP Engine — Architecture & Phase 1–8 Analysis

## 1. Phase 1: Samsung Music & Android Audio Behavioral Analysis

This document records the independent engineering analysis and clean-room reconstruction strategy used to build the **MX Studio Audio DSP Engine** across native Android (C++17 + NDK + Oboe + Media3) and Web Audio (TypeScript + Web Audio API).

> **Clean-Room & Attribution Boundary**: Zero proprietary Samsung binaries, APKs, Java/native symbols, or system libraries were disassembled or copied. All acoustic modules below are implemented independently from signal processing theory (Robert Bristow-Johnson Audio EQ Cookbook, Linkwitz-Riley/shelf filtering, asymmetric triode waveshaping, Mid/Side matrixing, feedback delay network reverberation, and ITU-R BS.1770 loudness approximation).

### 1.1 Layer Separation: App vs. Framework vs. Device Vendor DSP

| Layer | Examples | Scope & Control Surface | Reconstructible in App? |
| :--- | :--- | :--- | :--- |
| **Application-Level DSP** | Custom EQ, Bass Contour, Tube Coloration, Reverb, Spatializer inside Media3 `AudioProcessor` or Oboe stream | Operates directly on decoded PCM float/16-bit frames before AudioTrack/AAudio output | **Yes** — 100% deterministic, portable across all Android devices and browsers |
| **Samsung SoundAlive** | Presets (Normal, Pop, Classic, Jazz, Rock, Tube Amp Pro, Concert Hall, SoundAlive+), Bass/Treble/Vocal clarity, UHQ upscaling | System/app audio effect UI backed by Samsung audio HAL parameters on One UI devices | **Behaviorally Approximated** via custom 14-profile DSP presets, 10-band RBJ EQ, Tube harmonics, Spatial M/S stage, and Hall FDN |
| **Android System `AudioEffect` API** | `Equalizer`, `BassBoost`, `Virtualizer`, `LoudnessEnhancer` (`android.media.audiofx`) | Attached to ExoPlayer audio session ID; implementation varies wildly across SoC DSPs | **Superseded** by MX Studio's native C++ DSP (system effects are bypassed when native C++ DSP runs to prevent double-EQ) |
| **Dolby Atmos (System / Licensed)** | Object metadata decoder (`E-AC-3 JOC`), vendor headphone virtualization, device speaker tuning | Requires OEM HAL integration and Dolby AC-4/E-AC-3 JOC object metadata license | **Psychoacoustic Approximation Only** (true object metadata decoding requires licensed OEM/Dolby HAL; MX Studio uses stereo M/S + HRTF ITD crossfeed + dipole crosstalk + height shelf) |
| **Device-Level / OEM Tuning** | Speaker excursion limiters, receiver-top stereo balancing, Samsung Adapt Sound audiogram | Tied to Galaxy hardware microphones, speaker impedance curves, and AudioFlinger vendor blobs | **No** — hardware-specific. MX Studio provides an **Independent L/R Adaptive Hearing Profile** with test tones instead |

### 1.2 Hardware, Offload & Bluetooth Constraints

1. **Direct Audio Offload**: Android compressed audio offload (`AUDIO_OUTPUT_FLAG_DIRECT` / offload) bypasses app-level `AudioProcessor`s. MX Studio attaches PCM processing cleanly in Media3's `DefaultAudioSink` chain so 16-bit PCM frames pass through C++ DSP whenever effects are enabled.
2. **Bluetooth A2DP / LE Audio**: SBC/AAC/aptX/LDAC codecs introduce compression and 80–220 ms latency; MX Studio routes device type hints (`Auto / Headphones / Speakers`) so binaural HRTF crossfeed engages on wired/Bluetooth headphones while dipole crosstalk cancellation and 58 Hz excursion protection engage on device speakers.
3. **Sample Rate Support**: All biquad, delay, and envelope coefficients recalculate cleanly from `sampleRate` across **44.1 kHz, 48 kHz, 96 kHz, and 192 kHz** (clamping filter cutoffs strictly below Nyquist $0.48 \cdot f_s$).

---

## 2. Native C++17 DSP Engine (`/android/app/src/main/cpp/`)

### 2.1 Real-Time Audio Safety Guarantees
- **Zero heap allocations** inside `DspPipeline::processInterleavedFloat()` and `OboeAudioEngine::onAudioReady()`.
- **Lock-free double-buffered configuration swap**: UI/Kotlin threads call `updateConfig()` on the inactive `DspConfig` buffer and publish atomically (`std::atomic<uint32_t>` sequence/index), eliminating mutex contention on the audio thread.
- **Denormal protection**: Subnormal floats ($|x| < 10^{-24}$) are flushed to zero (`flushDenormal`) to avoid CPU stalls on ARM Cortex cores.
- **ARM64 NEON SIMD**: `#if defined(__ARM_NEON) && defined(__aarch64__)` vectorizes gain scaling and dry/wet mixing on Galaxy `arm64-v8a`, with clean portable C++17 fallback on `armeabi-v7a` and x86_64/desktop builds.
- **Smooth parameter ramping**: Gain and mix targets slew per sample (`Smoother`) to prevent zipper noise, clicks, and pops when switching presets or dragging sliders.

### 2.2 Processing Modules

| # | C++ Module | DSP Implementation | Controls & Modes |
| :-: | :--- | :--- | :--- |
| 1 | `BiquadEqModule` | 10-band RBJ Audio EQ Cookbook (`31 Hz`–`16 kHz`) + 24 dB/oct HPF/LPF | Gain (`±12 dB`), Q (`0.4–4.0`), `Peaking / LowShelf / HighShelf`, Bypass |
| 2 | `BassEnhancerModule` | Sub-bass shelf + punch peaking + split-band odd/even harmonic saturation + excursion protection | **5 Modes**: Natural, Deep, Punch, Warm, Studio |
| 3 | `TubeAmpModule` | 2x oversampled linear-interpolated `1024`-pt asymmetric triode LUT waveshaper | **5 Modes**: Warm, Vintage, Clean, Rich, Soft Saturation |
| 4 | `SpatialSurroundModule` | Mid/Side matrix + headphone ITD low-passed crossfeed (`0.48 ms`) + speaker dipole crosstalk cancellation + height/dialogue filters | **5 Modes**: Wide, 3D Stage, Headphone HRTF, Speaker Dipole, Cinema Atmos |
| 5 | `ConcertHallReverbModule` | Pre-delay ring buffer + early reflection taps + 4 parallel LP-damped comb filters + 2 series allpass diffusers | **7 Presets**: Room, Studio, Hall, Cathedral, Stage, Plate, Custom |
| 6 | `HearingProfileModule` | Independent 10-band Left & Right biquad banks (`±12 dB` per ear) | Independent L/R ear curves + L/R test tones |
| 7 | `DynamicsModule` | Soft-knee RMS/Peak envelope compressor + lookahead peak ceiling limiter | **5 Compressor Modes**: Gentle, Vocal, Master, Broadcast, Night + `-0.5 dBTP` ceiling |
| 8 | `AudioAnalyzerModule` | `1024`-pt Radix-2 FFT + Hann window + 64-bin log spectrum + Peak/RMS/LUFS + Stereo Correlation + THD% | Live telemetry snapshot via JNI |
| 9 | `TestSignalGenerator` | Sine, Log Sweep (`20–20kHz`), Paul Kellet Pink Noise, White Noise, Dirac Impulse, L/R Ear Calibration Tones | Rendered through Oboe (`48 kHz`) or Web Audio |

### 2.3 Reorderable Pipeline (`DspPipeline`)
Stages execute in configurable `moduleOrder[8]` (`eq`, `bass`, `tube`, `spatial`, `reverb`, `hearing`, `compressor`, `limiter`), bracketed by smooth input/output gain stages and an atomic master bypass switch.

---

## 3. Android Integration (`/android/app/`)
- **`NativeDspEngine.kt` & `JniDspBridge.cpp`**: Manages native handle lifecycle, zero-copy `ByteBuffer` direct PCM16 processing (`GetDirectBufferAddress`), 61-scalar + array config pushes, and Oboe stream control.
- **`AtmosSpatialAudioProcessor.kt`**: Media3 `BaseAudioProcessor` routing PCM16 frames directly through `NativeDspEngine.processPcm16Direct()` with automatic Kotlin fallback if the native library is unavailable.
- **`OboeAudioEngine.cpp`**: Google Oboe `1.9.3` low-latency `AAudio`/`OpenSL ES` duplex stream used for instant Test Signal auditing, Hearing L/R ear calibration tones, and WAV Reference A/B playback.
- **`AudioStudioActivity.kt` & `DspVisualizerView.kt`**: Native 10-tab Android Material UI with live 256-bin Canvas FFT spectrum + 64-pt EQ response curve + `ReferenceComparator.kt` WAV A/B analyzer.

---

## 4. Web App Integration (`/src/`)
- **`src/utils/dspEngine.ts`**: Full TypeScript parity implementation including 14 `DSP_SOUND_PROFILES`, RBJ filter equations, tube/bass waveshapers, reverb impulse synthesizer, Radix-2 FFT (`radix2FftMagnitude`), ITU-R BS.1770 LUFS approximation, offline stereo DSP processor (`processStereoBlockOffline`), and WAV parser + A/B comparator (`compareReferenceVsDsp`).
- **`src/components/PlayerModal.tsx`**: Real-time Web Audio graph upgraded with `ChannelSplitterNode` -> 20 L/R Hearing biquads -> `ChannelMergerNode`, 5-mode Tube `WaveShaperNode`, 7-preset `ConvolverNode`, HPF/LPF, Limiter, and 2048-bin `AnalyserNode`.
- **`src/components/audio/AudioStudioModal.tsx` & `DspSpectrumCanvas.tsx`**: Browser-based 10-tab Audio DSP Studio accessible from Settings, BottomDock Tools, or inside the active Player.

---

## 5. Testing & Build Verification

1. **C++17 DSP Unit Tests (Linux Host)**:
   ```bash
   g++ -std=c++17 -O3 -Wall -Wextra -I android/app/src/main/cpp \
     android/app/src/main/cpp/dsp/*.cpp android/app/src/main/cpp/test_dsp_engine.cpp \
     -lm -o /tmp/test_dsp_engine && /tmp/test_dsp_engine
   ```
2. **TypeScript DSP & Player Unit Tests**:
   ```bash
   npx --yes tsx --test src/utils/dspEngine.test.ts src/utils/playerState.test.ts
   ```
3. **Android APK Build (GitHub Actions)**:
   `/.github/workflows/build-apk.yml` provisions JDK 17, Gradle 8.10.2, Android SDK 35, `ndk;27.0.12077973`, and `cmake;3.22.1` to build universal `arm64-v8a` + `armeabi-v7a` Debug and signed Release APKs with Prefab + Google Oboe `1.9.3`.
