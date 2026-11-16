import React from 'react';
import {
  FolderSearch,
  Globe,
  Headphones,
  Languages,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Trash2,
  Zap,
} from 'lucide-react';
import { APP_LANGUAGES, type TranslationStrings } from '../i18n/translations';
import type { AppLanguage, BufferProfile, DecoderMode, PlayerSettings } from '../types/media';
import { ALL_AUDIO_FORMATS_LABEL } from '../utils/storageScanner';
import { ApkBuildPanel } from './ApkBuildPanel';

interface SettingsViewProps {
  settings: PlayerSettings;
  strings: TranslationStrings;
  connectedFolderName: string | null;
  detectedFileCount: number;
  hasSavedStorageHandle: boolean;
  onUpdateSettings: (patch: Partial<PlayerSettings>) => void;
  onScanStorageFolder: () => void;
  onRescanSavedStorage: () => void;
  onDisconnectStorage: () => void;
}

export function SettingsView({
  settings,
  strings,
  connectedFolderName,
  detectedFileCount,
  hasSavedStorageHandle,
  onUpdateSettings,
  onScanStorageFolder,
  onRescanSavedStorage,
  onDisconnectStorage,
}: SettingsViewProps) {
  return (
    <div className="mx-panel-enter space-y-8">
      <div>
        <div className="mb-5">
          <h1 className="font-display text-lg font-bold text-white sm:text-xl">
            {strings.settingsTitle}
          </h1>
          <p className="mt-1 max-w-2xl text-xs text-slate-400 sm:text-sm">
            {strings.settingsSubtitle}
          </p>
        </div>

        {/* Single-layer obsidian cards (zero card-in-card nesting) */}
        <div className="grid gap-5 lg:grid-cols-2">
          {/* App Language Selection */}
          <section className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 sm:p-6">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
              <Languages className="h-4 w-4 text-blue-400 shrink-0" aria-hidden="true" />
              <span>App Interface Language</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Switch menus, navigation, and library controls across multiple languages.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {APP_LANGUAGES.map((lang) => {
                const active = settings.language === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => onUpdateSettings({ language: lang.code as AppLanguage })}
                    aria-pressed={active}
                    className={`min-h-[40px] rounded-xl px-3.5 text-xs font-semibold transition-all duration-150 cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/20'
                        : 'border border-white/[0.08] bg-[#171C28] text-slate-300 hover:border-white/[0.15] hover:text-white'
                    }`}
                  >
                    {lang.nativeLabel}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Full Storage Permission & Persistent Auto-Scan */}
          <section className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                <FolderSearch className="h-4 w-4 text-blue-400 shrink-0" aria-hidden="true" />
                <span>Full Storage &amp; Auto-Folders</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoScanStorage}
                onClick={() =>
                  onUpdateSettings({ autoScanStorage: !settings.autoScanStorage })
                }
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  settings.autoScanStorage
                    ? 'bg-blue-600 text-white'
                    : 'border border-white/[0.08] bg-[#171C28] text-slate-400'
                }`}
              >
                {settings.autoScanStorage ? 'Auto On' : 'Manual'}
              </button>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              {connectedFolderName
                ? `Connected to "${connectedFolderName}" · ${detectedFileCount} media files auto-grouped into folders.`
                : 'Grant storage root access once so every subfolder, video, and audio format is auto-detected without picking files individually.'}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onScanStorageFolder}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] cursor-pointer"
              >
                <FolderSearch className="h-3.5 w-3.5" aria-hidden="true" />
                {strings.connectStorageBtn}
              </button>

              {hasSavedStorageHandle && (
                <>
                  <button
                    type="button"
                    onClick={onRescanSavedStorage}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {strings.rescanStorageBtn}
                  </button>
                  <button
                    type="button"
                    onClick={onDisconnectStorage}
                    aria-label="Forget saved storage access"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3.5 text-xs font-medium text-rose-400 transition-colors hover:border-rose-500/30 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset
                  </button>
                </>
              )}
            </div>
          </section>

          {/* Smooth Zero-Lag Video Engine */}
          <section className="space-y-4 rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 sm:p-6">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
              <Zap className="h-4 w-4 text-blue-400 shrink-0" aria-hidden="true" />
              <span>Smooth Zero-Lag Playback Engine</span>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-300">
                Default Decoder Mode
              </span>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {(['HW+', 'HW', 'SW'] as DecoderMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onUpdateSettings({ defaultDecoder: mode })}
                    className={`h-10 rounded-xl font-mono text-xs font-semibold transition-all duration-150 cursor-pointer ${
                      settings.defaultDecoder === mode
                        ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/20'
                        : 'border border-white/[0.08] bg-[#171C28] text-slate-300 hover:border-white/[0.15] hover:text-white'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-300">
                Buffer &amp; Hardware Frame Profile
              </span>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    { id: 'smooth', label: 'Smooth Cinema (Zero-Lag)' },
                    { id: 'fast', label: 'Instant Start (Low Latency)' },
                  ] as { id: BufferProfile; label: string }[]
                ).map((profile) => (
                  <button
                    key={profile.id}
                    type="button"
                    onClick={() => onUpdateSettings({ bufferProfile: profile.id })}
                    className={`min-h-[40px] rounded-xl px-3 text-xs font-medium transition-all duration-150 cursor-pointer ${
                      settings.bufferProfile === profile.id
                        ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/20'
                        : 'border border-white/[0.08] bg-[#171C28] text-slate-300 hover:border-white/[0.15] hover:text-white'
                    }`}
                  >
                    {profile.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
              <div>
                <span className="block text-xs font-medium text-slate-300">
                  Double-Tap Seek
                </span>
                <div className="mt-2 grid grid-cols-4 gap-1.5">
                  {([5, 10, 15, 30] as const).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => onUpdateSettings({ seekStepSec: sec })}
                      className={`h-9 rounded-xl font-mono text-xs font-semibold transition-all duration-150 cursor-pointer ${
                        settings.seekStepSec === sec
                          ? 'bg-blue-600 text-white'
                          : 'border border-white/[0.08] bg-[#171C28] text-slate-300 hover:text-white'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col justify-between">
                <span className="block text-xs font-medium text-slate-300">
                  Resume Memory
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.resumePlayback}
                  onClick={() =>
                    onUpdateSettings({ resumePlayback: !settings.resumePlayback })
                  }
                  className={`mt-2 h-9 rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                    settings.resumePlayback
                      ? 'bg-blue-600 text-white'
                      : 'border border-white/[0.08] bg-[#171C28] text-slate-400'
                  }`}
                >
                  {settings.resumePlayback ? 'Resume Enabled' : 'Start from 00:00'}
                </button>
              </div>
            </div>
          </section>

          {/* All Audio Formats & Preferred Track Language */}
          <section className="space-y-4 rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 sm:p-6">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
              <Headphones className="h-4 w-4 text-blue-400 shrink-0" aria-hidden="true" />
              <span>All Audio Formats &amp; Multi-Language Tracks</span>
            </div>

            <div>
              <label
                htmlFor="preferred-audio-lang"
                className="flex items-center gap-1.5 text-xs font-medium text-slate-300"
              >
                <Globe className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                Preferred Default Audio Track Language
              </label>
              <select
                id="preferred-audio-lang"
                value={settings.preferredAudioLanguage}
                onChange={(e) =>
                  onUpdateSettings({ preferredAudioLanguage: e.target.value })
                }
                className="mt-2 h-10 w-full rounded-xl border border-white/[0.08] bg-[#171C28] px-3 text-xs font-medium text-white focus:border-blue-500 focus:outline-none"
              >
                <option value="Tamil">Tamil (தமிழ்)</option>
                <option value="English">English</option>
                <option value="Hindi">Hindi (हिन्दी)</option>
                <option value="Telugu">Telugu (తెలుగు)</option>
                <option value="Malayalam">Malayalam (മലയാളം)</option>
                <option value="Japanese">Japanese (日本語)</option>
                <option value="Spanish">Spanish (Español)</option>
              </select>
            </div>

            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Sliders className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                Supported Audio Codecs (Native Android FFmpeg + Web Audio)
              </div>
              <p className="mt-2 font-mono text-xs leading-relaxed text-slate-400">
                {ALL_AUDIO_FORMATS_LABEL.join(' · ')}
              </p>
            </div>

            <div className="flex items-center gap-2.5 border-t border-white/[0.06] pt-3.5 text-xs text-slate-400">
              <ShieldCheck className="h-4 w-4 shrink-0 text-blue-400" aria-hidden="true" />
              <span>
                You can attach external dubbed audio files (`.mp3`, `.aac`, `.flac`, `.opus`, `.ac3`, `.dts`) directly inside the Player&apos;s <span className="font-mono text-slate-200">Audio &amp; EQ</span> panel with A/V sync offset.
              </span>
            </div>
          </section>
        </div>
      </div>

      <ApkBuildPanel />
    </div>
  );
}
