import React, { useEffect, useRef, useState } from 'react';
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
    name: Build MX Studio Android APK
    runs-on: ubuntu-24.04

    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: '22'
      - name: Build Web Bundle into Android Assets
        env:
          YOUTUBE_DL_SKIP_DOWNLOAD: 'true'
          ELECTRON_SKIP_BINARY_DOWNLOAD: '1'
        run: |
          npm install --no-audit --no-fund
          npm run build
          rm -rf android/app/src/main/assets/web
          mkdir -p android/app/src/main/assets/web
          cp -r dist/. android/app/src/main/assets/web/
          rm -rf android/app/src/main/assets/web/assets/aistudio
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
    namespace = "com.mxstudio.app"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.mxstudio.player"
        minSdk = 23
        targetSdk = 35
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("io.github.anilbeesetti:nextlib-media3ext:1.8.0-0.9.0")
    implementation("com.squareup.okhttp3:okhttp-dnsoverhttps:4.12.0")
    implementation("com.github.TorrentStream:TorrentStream-Android:3.0.0")
}`;

const ANDROID_FILES = [
  '.github/workflows/build-apk.yml',
  'android/app/build.gradle.kts',
  'android/app/src/main/AndroidManifest.xml',
  'android/app/src/main/java/com/mxstudio/app/MainActivity.kt',
  'android/app/src/main/java/com/mxstudio/app/LocalWebBridgeServer.kt',
  'android/app/src/main/java/com/mxstudio/app/NativePlayerActivity.kt',
  'android/app/src/main/java/com/mxstudio/app/backend/MoviesService.kt',
  'android/app/src/main/java/com/mxstudio/app/backend/TorrentService.kt',
  'android/app/src/main/java/com/mxstudio/app/backend/LiveTvService.kt',
  'android/app/src/main/java/com/mxstudio/app/backend/NetClient.kt',
  'src/utils/androidBridge.ts',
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
              Web-to-Android APK &amp; CI Build Pipeline
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              Self-contained WebView shell + loopback HTTP/1.1 API server + Jetpack Media3 1.8.0 (NextLib FFmpeg) in{' '}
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
              01. Sync Web Bundle
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              CI runs <span className="font-mono text-white">npm run build</span> and packages the latest React UI directly into{' '}
              <span className="font-mono text-white">assets/web/</span>.
            </p>
          </div>
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <Terminal className="h-4 w-4" aria-hidden="true" />
              02. Local Bridge &amp; Media3
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Embedded Kotlin backend handles 1TamilMV, NetMirror, Moviesda, isaiDub, DoH 1.1.1.1, and libtorrent streaming directly on-device.
            </p>
          </div>
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <FileCode2 className="h-4 w-4" aria-hidden="true" />
              03. Install Release APK
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Download signed ARM64/ARMv7 APKs with hardware &amp; FFmpeg SW decoding for MKV, HEVC, AC-3, ClearKey DASH, and torrents.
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
            WebView UI coupled with Media3 1.8.0 + NextLib FFmpeg player, Cloudflare 1.1.1.1 DoH resolvers, and TorrentStream P2P engine.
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
