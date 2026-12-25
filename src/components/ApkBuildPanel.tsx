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
      - name: Build Web App & Sync Capacitor Android Project
        env:
          YOUTUBE_DL_SKIP_DOWNLOAD: 'true'
          ELECTRON_SKIP_BINARY_DOWNLOAD: '1'
        run: |
          npm install --no-audit --no-fund
          npm run build
          npx cap sync android
      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: '21'
      - name: Build Debug & Signed Release APKs
        working-directory: android
        run: ./gradlew assembleDebug assembleRelease --no-daemon`;

const CAPACITOR_SNIPPET = `import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mxstudio.player',
  appName: 'MX Studio',
  webDir: 'dist',
  backgroundColor: '#050608',
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#050608',
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;`;

const ANDROID_FILES = [
  'capacitor.config.ts',
  '.github/workflows/build-apk.yml',
  'android/app/build.gradle',
  'android/variables.gradle',
  'android/app/src/main/AndroidManifest.xml',
  'android/app/src/main/java/com/mxstudio/player/MainActivity.java',
  'android/app/src/main/res/values/styles.xml',
  'android/app/src/main/res/xml/network_security_config.xml',
  'android/app/src/main/assets/public/index.html',
  'android/gradlew',
];

export function ApkBuildPanel() {
  const [selectedSnippet, setSelectedSnippet] = useState<'workflow' | 'capacitor'>('workflow');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const activeText = selectedSnippet === 'workflow' ? WORKFLOW_SNIPPET : CAPACITOR_SNIPPET;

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
              Web-to-Android Capacitor APK Pipeline
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-300 sm:text-sm">
              Fresh Capacitor 8 Android shell generated directly from the built webapp in{' '}
              <span className="font-mono text-amber-300">android/</span> paired with automated
              Gradle builds in{' '}
              <span className="font-mono text-amber-300">.github/workflows/build-apk.yml</span>.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-200 shrink-0">
            <span className="inline-flex items-center gap-1.5 font-mono text-cyan-300">
              <Smartphone className="h-4 w-4 text-amber-400" aria-hidden="true" />
              Min SDK 24 · Target SDK 36
            </span>
          </div>
        </div>

        <div className="grid divide-y divide-white/[0.07] md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <GitBranch className="h-4 w-4" aria-hidden="true" />
              01. Build &amp; Sync Webapp
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Run <span className="font-mono text-white">npm run android:sync</span> to build{' '}
              <span className="font-mono text-white">dist/</span> and sync web assets into{' '}
              <span className="font-mono text-white">android/app/src/main/assets/public/</span>.
            </p>
          </div>
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <Terminal className="h-4 w-4" aria-hidden="true" />
              02. Capacitor WebView Shell
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              OLED Noir <span className="font-mono text-white">MainActivity</span> enables autoplay, local storage access, cleartext streaming, and hardware acceleration.
            </p>
          </div>
          <div className="p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <FileCode2 className="h-4 w-4" aria-hidden="true" />
              03. Compile Release APK
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Run <span className="font-mono text-white">./gradlew assembleRelease</span> in Android Studio / GitHub Actions to output signed debug and release APKs.
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-12">
        <section className="rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6 lg:col-span-5">
          <h3 className="font-display text-sm font-semibold text-white">
            Generated Android &amp; CI Files
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            Clean Capacitor 8 project synced from the Vite production bundle with Gradle wrapper and CI workflow.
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
                onClick={() => setSelectedSnippet('capacitor')}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  selectedSnippet === 'capacitor'
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                capacitor.config.ts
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
