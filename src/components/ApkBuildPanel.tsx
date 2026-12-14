import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, FileCode2, GitBranch, Smartphone, Terminal } from 'lucide-react';

const WORKFLOW_SNIPPET = `name: Build MX Clone Android APK

on:
  push:
    branches: [ main, master ]
  pull_request:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build-apk:
    name: Build Universal ARM Debug & Signed Release APKs
    runs-on: ubuntu-24.04

    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: '17'
      - uses: gradle/actions/setup-gradle@v5
        with:
          gradle-version: '8.10.2'
      - name: Build Debug & Release APKs
        working-directory: android
        run: gradle assembleDebug assembleRelease --no-daemon`;

const GRADLE_SNIPPET = `android {
    namespace = "com.mxclone.player"
    compileSdk = 35
    ndkVersion = "27.0.12077973"
    defaultConfig {
        applicationId = "com.mxstudio.player"
        minSdk = 23
        targetSdk = 35
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
        externalNativeBuild {
            cmake {
                arguments("-DANDROID_STL=c++_shared")
                cppFlags("-std=c++17")
            }
        }
    }
    buildFeatures {
        prefab = true
        viewBinding = true
    }
}

dependencies {
    implementation("androidx.media3:media3-exoplayer:1.5.0")
    implementation("com.google.oboe:oboe:1.9.3")
}`;

const ANDROID_FILES = [
  '.github/workflows/build-apk.yml',
  'android/app/build.gradle.kts',
  'android/app/src/main/cpp/CMakeLists.txt',
  'android/app/src/main/cpp/dsp/DspPipeline.cpp',
  'android/app/src/main/cpp/oboe/OboeAudioEngine.cpp',
  'android/app/src/main/cpp/jni/JniDspBridge.cpp',
  'android/app/src/main/java/com/mxclone/player/audio/NativeDspEngine.kt',
  'android/app/src/main/java/com/mxclone/player/audio/AtmosSpatialAudioProcessor.kt',
  'android/app/src/main/java/com/mxclone/player/ui/AudioStudioActivity.kt',
  'android/app/src/main/java/com/mxclone/player/ui/PlayerActivity.kt',
  'android/app/src/main/java/com/mxclone/player/service/PlaybackService.kt',
  'docs/DSP_ARCHITECTURE.md',
];

export function ApkBuildPanel() {
  const [selectedSnippet, setSelectedSnippet] = useState<'workflow' | 'gradle'>('workflow');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const activeText = selectedSnippet === 'workflow' ? WORKFLOW_SNIPPET : GRADLE_SNIPPET;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-3xl border border-white/[0.08] bg-[#0B0D13]">
        <div className="flex flex-col gap-4 border-b border-white/[0.07] p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              Native Android APK &amp; CI Build Pipeline
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              Complete Kotlin + Jetpack Media3 1.5.0 native project in{' '}
              <span className="font-mono text-amber-300">android/</span> paired with automated
              Universal ARM builds in{' '}
              <span className="font-mono text-amber-300">.github/workflows/build-apk.yml</span>.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-200 shrink-0">
            <span className="inline-flex items-center gap-1.5 font-mono text-cyan-300">
              <Smartphone className="h-4 w-4 text-amber-400" aria-hidden="true" />
              Min SDK 23 · Target SDK 35
            </span>
          </div>
        </div>

        <div className="grid divide-y divide-white/[0.07] md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <GitBranch className="h-4 w-4" aria-hidden="true" />
              01. Push to GitHub
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Push updates to <span className="font-mono text-white">main</span> or trigger{' '}
              <span className="font-mono text-white">Build MX Clone Android APK</span> from Actions.
            </p>
          </div>
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <Terminal className="h-4 w-4" aria-hidden="true" />
              02. Gradle &amp; Media3 Build
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Provisions JDK 17, Android SDK 35, and Gradle 8.10.2 to compile universal ARM64/ARMv7 debug and signed release APKs.
            </p>
          </div>
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <FileCode2 className="h-4 w-4" aria-hidden="true" />
              03. Install Release APK
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Grab signed APKs from workflow artifacts with Dolby Atmos Spatial DSP, Scene Bookmarks, Favorites, and Color Profiles.
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-12">
        <section className="rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6 lg:col-span-5">
          <h3 className="font-display text-sm font-semibold text-white">
            Included Android &amp; CI Source Files
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            Native Media3 ExoPlayer with 2.0x Hold Speed Boost, Scene Bookmarks, Color Profiles, Favorites, Equalizer, 200% Boost, Kids Lock, PiP, and PIN Vault.
          </p>
          <ul className="mt-4 divide-y divide-white/[0.07]">
            {ANDROID_FILES.map((filePath) => (
              <li
                key={filePath}
                className="py-2.5 font-mono text-xs text-slate-200 truncate"
              >
                {filePath}
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#050608] p-1">
              <button
                type="button"
                onClick={() => setSelectedSnippet('workflow')}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  selectedSnippet === 'workflow'
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                build-apk.yml
              </button>
              <button
                type="button"
                onClick={() => setSelectedSnippet('gradle')}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  selectedSnippet === 'gradle'
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                app/build.gradle.kts
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.05] px-3.5 text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.12] cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Config
                </>
              )}
            </button>
          </div>

          <pre className="mt-4 max-h-80 overflow-auto rounded-2xl border border-white/[0.08] bg-[#050608] p-4 font-mono text-xs leading-relaxed text-slate-200">
            <code>{activeText}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
