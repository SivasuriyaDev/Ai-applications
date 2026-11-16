import React from 'react';
import { Film, FolderOpen, FolderSearch, Lock, Music, Settings } from 'lucide-react';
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
    { id: 'vault', label: strings.navVault, icon: Lock },
    { id: 'settings', label: strings.navSettings, icon: Settings },
  ];

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0D0F14]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:gap-8 sm:px-6">
          {/* Zone 1: Brand wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('folders');
            }}
            className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0 sm:text-lg"
          >
            MX Studio
          </a>

          {/* Zone 2: Concise single-line navigation links */}
          <nav aria-label="Primary sections" className="hidden md:flex items-center gap-6">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${
                    isActive
                      ? 'text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[11px] h-0.5 bg-blue-500"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action (One-Tap Storage Folder Auto-Scan) */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={onScanStorage}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500 active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 sm:gap-2 sm:px-4"
            >
              <FolderSearch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="max-w-[140px] truncate sm:max-w-none">{strings.scanFolderCta}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t border-slate-800 bg-[#0D0F14]/95 backdrop-blur-md md:hidden"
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
              className={`flex min-h-[54px] flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive ? 'text-blue-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span className="max-w-full truncate px-0.5">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
