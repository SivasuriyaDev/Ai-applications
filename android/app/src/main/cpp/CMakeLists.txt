cmake_minimum_required(VERSION 3.22.1)
project(mx_dsp_engine LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(oboe REQUIRED CONFIG)

add_library(
    mx_dsp_engine
    SHARED
    dsp/AdaptiveSpectralModule.cpp
    dsp/BiquadEqModule.cpp
    dsp/BassEnhancerModule.cpp
    dsp/TubeAmpModule.cpp
    dsp/SpatialSurroundModule.cpp
    dsp/ConcertHallReverbModule.cpp
    dsp/HearingProfileModule.cpp
    dsp/DynamicsModule.cpp
    dsp/AudioAnalyzerModule.cpp
    dsp/TestSignalGenerator.cpp
    dsp/DspPipeline.cpp
    oboe/OboeAudioEngine.cpp
    jni/JniDspBridge.cpp
)

target_include_directories(
    mx_dsp_engine
    PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
)

target_compile_options(
    mx_dsp_engine
    PRIVATE
    -O3
    -ffast-math
    -Wall
    -Wextra
)

target_link_libraries(
    mx_dsp_engine
    PRIVATE
    oboe::oboe
    log
    android
)
