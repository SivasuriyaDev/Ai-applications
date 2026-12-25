import React from 'react';
import {
  FolderSearch,
  Globe,
  Headphones,
  Languages,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { APP_LANGUAGES, type TranslationStrings } from '../i18n/translations';
import type {
  AppLanguage,
  BufferProfile,
  DecoderMode,
  PlayerSettings,
} from '../types/media';
import { ALL_AUDIO_FORMATS_LABEL } from '../utils/storageScanner';
import { ApkBuildPanel } from './ApkBuildPanel';
import { ConnectivityPanel } from './ConnectivityPanel';
import { ScraperConfigPanel } from './ScraperConfigPanel';

interface SettingsViewProps {
  settings: PlayerSettings;
  strings: TranslationStrings;
  connectedFolderName: string | null;
  detectedFileCount: number;
  hasSavedStorageHandle: boolean;
  activeDspProfileName?: string;
  onOpenAudioStudio?: () => void;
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
  activeDspProfileName = 'soundalive',
  onOpenAudioStudio,
  onUpdateSettings,
  onScanStorageFolder,
  onRescanSavedStorage,
  onDisconnectStorage,
}: SettingsViewProps) {
  return (
    <div className="mx-panel-enter space-y-8">
      <div>
        <p className="mb-5 max-w-2xl text-xs text-slate-400 sm:text-sm">
          {strings.settingsSubtitle}
        </p>

        <div className="grid gap-5 lg:grid-cols-2">
          {/* App Interface Language & Studio Edition */}
          <section className="space-y-5 rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                  <Languages className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
                  <span>App Interface Language</span>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  OLED Noir
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-400">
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
                      className={`min-h-[40px] rounded-full px-4 text-xs font-semibold transition-all duration-150 cursor-pointer ${
                        active
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/20 hover:text-white'
                      }`}
                    >
                      {lang.nativeLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-white/[0.07] pt-4 text-xs text-slate-400">
              Dedicated pure-dark cinema interface engineered for zero glare and crisp OLED contrast across library, Live TV, Movies OTT, and player HUDs.
            </div>
          </section>

          {/* Full Storage Permission & Persistent Auto-Scan */}
          <section className="rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
                <FolderSearch className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>Full Storage &amp; Auto-Folders</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoScanStorage}
                onClick={() =>
                  onUpdateSettings({ autoScanStorage: !settings.autoScanStorage })
                }
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  settings.autoScanStorage
                    ? 'bg-emerald-400 text-slate-950'
                    : 'border border-white/10 bg-white/[0.04] text-slate-300'
                }`}
              >
                {settings.autoScanStorage ? 'Auto On' : 'Manual'}
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              {connectedFolderName
                ? `Connected to "${connectedFolderName}" · ${detectedFileCount} media files auto-grouped into folders.`
                : 'Grant storage root access once so every subfolder, video, and audio format is auto-detected without picking files individually.'}
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onScanStorageFolder}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-emerald-400 px-4 text-xs font-bold text-slate-950 transition-all duration-150 hover:bg-emerald-300 active:scale-[0.97] cursor-pointer"
              >
                <FolderSearch className="h-3.5 w-3.5" aria-hidden="true" />
                {strings.connectStorageBtn}
              </button>

              {hasSavedStorageHandle && (
                <>
                  <button
                    type="button"
                    onClick={onRescanSavedStorage}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-4 text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.1] cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {strings.rescanStorageBtn}
                  </button>
                  <button
                    type="button"
                    onClick={onDisconnectStorage}
                    aria-label="Forget saved storage access"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/12 px-4 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset
                  </button>
                </>
              )}
            </div>
          </section>

          {/* Smooth Zero-Lag Video Engine */}
          <section className="space-y-4 rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
              <Zap className="h-4 w-4 text-cyan-400 shrink-0" aria-hidden="true" />
              <span>Zero-Lag Playback Engine</span>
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
                    className={`h-10 rounded-xl font-mono text-xs font-bold transition-all duration-150 cursor-pointer ${
                      settings.defaultDecoder === mode
                        ? 'bg-white text-slate-950 shadow-sm'
                        : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/20 hover:text-white'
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
                    className={`min-h-[40px] rounded-xl px-3 text-xs font-semibold transition-all duration-150 cursor-pointer ${
                      settings.bufferProfile === profile.id
                        ? 'bg-amber-400 text-slate-950'
                        : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/20 hover:text-white'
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
                      className={`h-9 rounded-xl font-mono text-xs font-bold transition-all duration-150 cursor-pointer ${
                        settings.seekStepSec === sec
                          ? 'bg-cyan-400 text-slate-950'
                          : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:text-white'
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
                  className={`mt-2 h-9 rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
                    settings.resumePlayback
                      ? 'bg-cyan-400 text-slate-950'
                      : 'border border-white/10 bg-white/[0.04] text-slate-300'
                  }`}
                >
                  {settings.resumePlayback ? 'Resume Enabled' : 'Start from 00:00'}
                </button>
              </div>
            </div>

            <div className="border-t border-white/[0.07] pt-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <span className="block text-xs font-medium text-slate-300">
                    Default Video Player (All Videos, Movies &amp; Live TV)
                  </span>
                  <span className="block text-[11px] text-slate-500">
                    Full MX Studio Player includes all controls (HW+/HW/SW, gestures, EQ/DSP, speed, zoom, subtitles, lock &amp; sleep timer). Native ExoPlayer stays available as fallback for unsupported codecs.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.movieNativePlayerDefault !== true}
                  onClick={() =>
                    onUpdateSettings({
                      movieNativePlayerDefault: settings.movieNativePlayerDefault !== true,
                    })
                  }
                  className={`h-9 w-full shrink-0 rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer sm:w-auto ${
                    settings.movieNativePlayerDefault !== true
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-white/[0.04] text-slate-300'
                  }`}
                >
                  {settings.movieNativePlayerDefault !== true
                    ? 'Full MX Studio Player (Default)'
                    : 'Basic Native ExoPlayer'}
                </button>
              </div>
            </div>
          </section>

          {/* All Audio Formats & Preferred Track Language */}
          <section className="space-y-4 rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
              <Headphones className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span>All Audio Formats &amp; Multi-Language Tracks</span>
            </div>

            <div>
              <label
                htmlFor="preferred-audio-lang"
                className="flex items-center gap-1.5 text-xs font-medium text-slate-300"
              >
                <Globe className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                Preferred Default Audio Track Language
              </label>
              <select
                id="preferred-audio-lang"
                value={settings.preferredAudioLanguage}
                onChange={(e) =>
                  onUpdateSettings({ preferredAudioLanguage: e.target.value })
                }
                className="glass-input mt-2 h-10 w-full rounded-xl px-3 text-xs font-medium text-white focus:outline-none"
              >
                <option value="Tamil" className="bg-[#0B0D13]">Tamil (தமிழ்)</option>
                <option value="English" className="bg-[#0B0D13]">English</option>
                <option value="Hindi" className="bg-[#0B0D13]">Hindi (हिन्दी)</option>
                <option value="Telugu" className="bg-[#0B0D13]">Telugu (తెలుగు)</option>
                <option value="Malayalam" className="bg-[#0B0D13]">Malayalam (മലയാളം)</option>
                <option value="Japanese" className="bg-[#0B0D13]">Japanese (日本語)</option>
                <option value="Spanish" className="bg-[#0B0D13]">Spanish (Español)</option>
              </select>
            </div>

            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Sliders className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                Supported Audio Codecs (Native Android FFmpeg + Web Audio)
              </div>
              <p className="mt-2 font-mono text-xs leading-relaxed text-slate-400">
                {ALL_AUDIO_FORMATS_LABEL.join(' · ')}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.07] pt-3.5 text-xs text-slate-300">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                <span>
                  DSP Profile: <span className="font-mono text-amber-300">{activeDspProfileName}</span> · 10-Band EQ, Tube Amp, Spatial, Reverb, Hearing L/R &amp; WAV A/B
                </span>
              </div>
              {onOpenAudioStudio && (
                <button
                  type="button"
                  onClick={onOpenAudioStudio}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-amber-400 px-4 text-xs font-bold text-slate-950 shadow-sm hover:bg-amber-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sliders className="h-3.5 w-3.5" aria-hidden="true" />
                  Open Audio DSP Studio
                </button>
              )}
            </div>
          </section>
        </div>
      </div>

      <ScraperConfigPanel />

      <ConnectivityPanel />

      <ApkBuildPanel />
    </div>
  );
}
