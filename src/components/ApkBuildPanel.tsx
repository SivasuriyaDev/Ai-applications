import React, { useState } from 'react';
import { Check, Copy, FileCode2, GitBranch, Smartphone, Terminal } from 'lucide-react';

const WORKFLOW_SNIPPET = `name: Build Android APK

on:
  push:
    branches: [ main, master ]
  pull_request:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build-apk:
    name: Build MX Clone Android APK
    runs-on: ubuntu-24.04

    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: '17'
      - name: Configure Android SDK 35
        run: |
          SDK_MGR="\${ANDROID_HOME:-/usr/local/lib/android/sdk}/cmdline-tools/latest/bin/sdkmanager"
          yes | "$SDK_MGR" --licenses >/dev/null || true
          "$SDK_MGR" "platforms;android-35" "build-tools;35.0.0"
      - uses: gradle/actions/setup-gradle@v5
        with:
          gradle-version: '8.10.2'
      - name: Build Debug & Release APKs
        working-directory: android
        run: gradle assembleDebug assembleRelease --no-daemon
      - uses: actions/upload-artifact@v6
        with:
          name: mx-clone-debug-apk
          path: android/build/outputs/apk-artifacts/MXClone-debug.apk`;

const GRADLE_SNIPPET = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.mxclone.player"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.mxclone.player"
        minSdk = 24
        targetSdk = 35
    }
}

dependencies {
    implementation("androidx.media3:media3-exoplayer:1.4.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.4.1")
    implementation("androidx.media3:media3-exoplayer-dash:1.4.1")
    implementation("androidx.media3:media3-ui:1.4.1")
}`;

const ANDROID_FILES = [
  '.github/workflows/build-apk.yml',
  'android/settings.gradle.kts',
  'android/build.gradle.kts',
  'android/app/build.gradle.kts',
  'android/app/src/main/AndroidManifest.xml',
  'android/app/src/main/java/com/mxclone/player/ui/MainActivity.kt',
  'android/app/src/main/java/com/mxclone/player/ui/PlayerActivity.kt',
  'android/app/src/main/java/com/mxclone/player/data/MediaScanner.kt',
];

export function ApkBuildPanel() {
  const [selectedSnippet, setSelectedSnippet] = useState<'workflow' | 'gradle'>('workflow');
  const [copied, setCopied] = useState(false);

  const activeText = selectedSnippet === 'workflow' ? WORKFLOW_SNIPPET : GRADLE_SNIPPET;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="glass-panel rounded-2xl">
        <div className="flex flex-col gap-4 border-b border-white/10 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              Native Android APK + GitHub Actions Auto-Build
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              A complete native Kotlin + Jetpack Media3 (ExoPlayer) Android project is included in{' '}
              <span className="font-mono text-cyan-200">android/</span> along with an automated
              GitHub Actions workflow at{' '}
              <span className="font-mono text-cyan-200">.github/workflows/build-apk.yml</span>.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-200 shrink-0">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Smartphone className="h-4 w-4 text-cyan-300" aria-hidden="true" />
              Min SDK 24 · Target SDK 35
            </span>
          </div>
        </div>

        <div className="grid divide-y divide-white/10 md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <GitBranch className="h-4 w-4" aria-hidden="true" />
              01. Push to GitHub
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Push this repository to your GitHub <span className="font-mono text-white">main</span> branch or trigger{' '}
              <span className="font-mono text-white">Build Android APK</span> manually under the Actions tab.
            </p>
          </div>
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-violet-300">
              <Terminal className="h-4 w-4" aria-hidden="true" />
              02. Automated Gradle Build
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              GitHub Actions provisions JDK 17, Android SDK 35, and Gradle 8.10.2, then compiles{' '}
              <span className="font-mono text-white">MXClone-debug.apk</span> and release APKs automatically.
            </p>
          </div>
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <FileCode2 className="h-4 w-4" aria-hidden="true" />
              03. Download APK Artifact
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Download <span className="font-mono text-white">mx-clone-debug-apk</span> directly from the workflow run artifacts (or GitHub Releases on <span className="font-mono text-white">v*</span> tags) and install on Android.
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-12">
        <section className="glass-panel rounded-2xl p-5 sm:p-6 lg:col-span-5">
          <h3 className="font-display text-sm font-semibold text-white">
            Included Android &amp; CI Files
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            Native Media3 ExoPlayer with gesture brightness/volume/seek, Equalizer, LoudnessEnhancer, `.srt`/`.vtt` picker, Kids/Screen Lock, PiP, and PIN Vault.
          </p>
          <ul className="mt-4 divide-y divide-white/10">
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

        <section className="glass-panel rounded-2xl p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-black/30 p-1">
              <button
                type="button"
                onClick={() => setSelectedSnippet('workflow')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  selectedSnippet === 'workflow'
                    ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                build-apk.yml
              </button>
              <button
                type="button"
                onClick={() => setSelectedSnippet('gradle')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  selectedSnippet === 'gradle'
                    ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                app/build.gradle.kts
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-3 text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.14] cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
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

          <pre className="mt-4 max-h-80 overflow-auto rounded-xl border border-white/10 bg-black/40 p-4 font-mono text-xs leading-relaxed text-slate-200">
            <code>{activeText}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
