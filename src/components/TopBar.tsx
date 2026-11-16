import React from 'react';
import {
  Download,
  Film,
  FolderOpen,
  FolderSearch,
  Lock,
  Music,
  Play,
  Settings,
} from 'lucide-react';
import type { TranslationStrings } from '../i18n/translations';
import type { ActiveTab } from '../types/media';

interface TopBarProps {
  activeTab: ActiveTab;
  strings: TranslationStrings;
  onSelectTab: (tab: ActiveTab) => void;
  onScanStorage: () => void;
}

export function TopBar({ activeTab, strings, onSelectTab, onScanStorage }: TopBarProps) {
  const navItems: {
    id: ActiveTab;
    label: string;
    icon: React.FC<{ className?: string }>;
  }[] = [
    { id: 'folders', label: strings.navFolders, icon: FolderOpen },
    { id: 'videos', label: strings.navVideos, icon: Film },
    { id: 'music', label: strings.navMusic, icon: Music },
    { id: 'downloader', label: strings.navDownloader, icon: Download },
    { id: 'vault', label: strings.navVault, icon: Lock },
    { id: 'settings', label: strings.navSettings, icon: Settings },
  ];

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#090B10]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:gap-8 sm:px-6">
          {/* Zone 1: Brand wordmark with crisp studio emblem */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('folders');
            }}
            className="group inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-sm shadow-blue-600/30 transition-transform duration-150 group-hover:scale-105">
              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
            </span>
            <span className="font-display text-base font-bold tracking-tight text-white sm:text-lg">
              MX Studio
            </span>
          </a>

          {/* Zone 2: Clean single-line navigation links */}
          <nav aria-label="Primary sections" className="hidden md:flex items-center gap-6">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative py-2 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${
                    isActive ? 'text-white' : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[11px] h-[2px] rounded-full bg-blue-500"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={onScanStorage}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 sm:gap-2 sm:px-4"
            >
              <FolderSearch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="max-w-[140px] truncate sm:max-w-none">{strings.scanFolderCta}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar (sleek studio dock) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-6 border-t border-white/[0.07] bg-[#090B10]/95 pb-safe backdrop-blur-xl md:hidden"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex min-h-[54px] min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-[10px] font-medium transition-colors duration-150 cursor-pointer active:scale-95 ${
                isActive ? 'text-blue-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-[2px] w-7 rounded-full bg-blue-500"
                />
              )}
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span className="max-w-full truncate px-0.5">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
