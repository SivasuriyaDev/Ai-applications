import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Clapperboard,
  Delete,
  Eye,
  EyeOff,
  Film,
  KeyRound,
  Lock,
  LockOpen,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import { validatePinCode } from '../utils/playerState';
import {
  clearVaultLockoutState,
  readVaultLockoutState,
  recordVaultFailedAttempt,
} from '../utils/vaultSecurity';
import { formatDuration, formatFileSize } from '../utils/subtitles';

interface VaultGateProps {
  isDefaultPin: boolean;
  isUnlocked: boolean;
  itemCount?: number;
  videoCount?: number;
  audioCount?: number;
  totalSizeBytes?: number;
  showChangePinModal: boolean;
  showLibraryPickerModal: boolean;
  publicLibraryItems: MediaItem[];
  selectionMode?: boolean;
  onImportFiles?: () => void;
  onOpenLibraryPicker?: () => void;
  onToggleSelectionMode?: () => void;
  onOpenChangePin?: () => void;
  onLockVault?: () => void;
  onCloseChangePinModal: () => void;
  onCloseLibraryPickerModal: () => void;
  onAddLibraryItemsToVault: (ids: string[]) => void;
  onVerifyPin: (candidatePin: string) => Promise<boolean>;
  onUnlock: () => void;
  onUpdatePin: (newPin: string) => Promise<void> | void;
  children: React.ReactNode;
}

export function VaultGate({
  isDefaultPin,
  isUnlocked,
  itemCount = 0,
  videoCount = 0,
  audioCount = 0,
  totalSizeBytes = 0,
  showChangePinModal,
  showLibraryPickerModal,
  publicLibraryItems,
  selectionMode = false,
  onImportFiles,
  onOpenLibraryPicker,
  onToggleSelectionMode,
  onOpenChangePin,
  onLockVault,
  onCloseChangePinModal,
  onCloseLibraryPickerModal,
  onAddLibraryItemsToVault,
  onVerifyPin,
  onUnlock,
  onUpdatePin,
  children,
}: VaultGateProps) {
  const [pinInput, setPinInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeTick, setShakeTick] = useState(0);
  const [confirmResetPin, setConfirmResetPin] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [lockoutSecondsLeft, setLockoutSecondsLeft] = useState<number>(() => {
    const st = readVaultLockoutState();
    return st.lockedUntilMs > Date.now()
      ? Math.ceil((st.lockedUntilMs - Date.now()) / 1000)
      : 0;
  });

  const [newPinInput, setNewPinInput] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [pinSavedMsg, setPinSavedMsg] = useState<string | null>(null);
  const [pinModalError, setPinModalError] = useState<string | null>(null);
  const pinSavedTimerRef = useRef<number | null>(null);

  const [pickedIds, setPickedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      if (pinSavedTimerRef.current !== null) {
        window.clearTimeout(pinSavedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (lockoutSecondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      const st = readVaultLockoutState();
      const left =
        st.lockedUntilMs > Date.now()
          ? Math.ceil((st.lockedUntilMs - Date.now()) / 1000)
          : 0;
      setLockoutSecondsLeft(left);
      if (left <= 0) {
        setErrorMsg(null);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [lockoutSecondsLeft]);

  useEffect(() => {
    if (!showChangePinModal) return;
    setPinModalError(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinModalError(null);
        setNewPinInput('');
        setShowNewPin(false);
        onCloseChangePinModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showChangePinModal, onCloseChangePinModal]);

  useEffect(() => {
    if (!showLibraryPickerModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickedIds(new Set());
        onCloseLibraryPickerModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showLibraryPickerModal, onCloseLibraryPickerModal]);

  const triggerPinError = (message: string) => {
    setErrorMsg(message);
    setPinInput('');
    setShakeTick((prev) => prev + 1);
  };

  const evaluateCompletePin = async (candidate: string) => {
    if (isVerifying) return;
    const lockState = readVaultLockoutState();
    if (lockState.lockedUntilMs > Date.now()) {
      const sec = Math.ceil((lockState.lockedUntilMs - Date.now()) / 1000);
      setLockoutSecondsLeft(sec);
      triggerPinError(`Too many attempts. Try again in ${sec}s.`);
      return;
    }

    setIsVerifying(true);
    try {
      const matched = await onVerifyPin(candidate);
      if (matched) {
        clearVaultLockoutState();
        setLockoutSecondsLeft(0);
        setErrorMsg(null);
        setPinInput('');
        setConfirmResetPin(false);
        onUnlock();
      } else {
        const res = recordVaultFailedAttempt();
        if (res.lockedNow) {
          const sec = Math.ceil((res.state.lockedUntilMs - Date.now()) / 1000);
          setLockoutSecondsLeft(sec);
          triggerPinError(`Too many wrong PINs. Locked for ${sec}s.`);
        } else {
          triggerPinError(
            isDefaultPin
              ? `Incorrect PIN (${res.remainingBeforeLock} tries left). Default PIN is 1234.`
              : `Incorrect PIN (${res.remainingBeforeLock} tries left).`
          );
        }
      }
    } finally {
      setIsVerifying(false);
    }
  };

  const handleDigit = (digit: string) => {
    if (lockoutSecondsLeft > 0 || isVerifying) return;
    setErrorMsg(null);
    if (pinInput.length < 4) {
      const next = pinInput + digit;
      setPinInput(next);
      if (next.length === 4) {
        void evaluateCompletePin(next);
      }
    }
  };

  const handleBackspace = () => {
    if (lockoutSecondsLeft > 0 || isVerifying) return;
    setErrorMsg(null);
    setPinInput((prev) => prev.slice(0, -1));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (lockoutSecondsLeft > 0) {
      triggerPinError(`Vault locked. Wait ${lockoutSecondsLeft}s.`);
      return;
    }
    if (!validatePinCode(pinInput)) {
      triggerPinError('Enter your 4-digit PIN.');
      return;
    }
    void evaluateCompletePin(pinInput);
  };

  const closePinModal = () => {
    setPinModalError(null);
    setNewPinInput('');
    setShowNewPin(false);
    onCloseChangePinModal();
  };

  const handleChangePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validatePinCode(newPinInput)) {
      setPinModalError('New PIN must be exactly 4 digits.');
      return;
    }
    await onUpdatePin(newPinInput);
    setPinModalError(null);
    setNewPinInput('');
    setShowNewPin(false);
    setPinSavedMsg('Vault PIN securely updated.');
    if (pinSavedTimerRef.current !== null) {
      window.clearTimeout(pinSavedTimerRef.current);
    }
    pinSavedTimerRef.current = window.setTimeout(() => {
      setPinSavedMsg(null);
      pinSavedTimerRef.current = null;
    }, 3500);
    onCloseChangePinModal();
  };

  const togglePicked = (id: string) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (isUnlocked) {
    return (
      <div className="mx-panel-enter space-y-5">
        {/* Unlocked OLED Carbon Vault Summary */}
        <div className="rounded-3xl border border-rose-500/20 bg-[#0B0D13] px-5 py-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-rose-500/35 bg-rose-500/12 text-rose-300">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-base font-bold text-white">
                    Private Vault Unlocked
                  </h2>
                  <span className="font-mono text-xs text-rose-300 tabular-nums">
                    {itemCount} {itemCount === 1 ? 'file' : 'files'}
                    {totalSizeBytes > 0 ? ` · ${formatFileSize(totalSizeBytes)}` : ''}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-400">
                  {videoCount} videos · {audioCount} audio tracks · Salted PIN protection &amp; auto-locks when app is hidden.
                </p>
              </div>
            </div>

            {/* Desktop Action Controls (mobile uses BottomDock) */}
            <div className="hidden flex-wrap items-center gap-2 lg:flex">
              {onImportFiles && (
                <button
                  type="button"
                  onClick={onImportFiles}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-rose-500 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Import to Vault
                </button>
              )}
              {onOpenLibraryPicker && (
                <button
                  type="button"
                  onClick={onOpenLibraryPicker}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-3 text-xs font-medium text-slate-100 hover:bg-white/[0.12] cursor-pointer"
                >
                  <Clapperboard className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  Add from Library
                </button>
              )}
              {itemCount > 0 && onToggleSelectionMode && (
                <button
                  type="button"
                  onClick={onToggleSelectionMode}
                  aria-pressed={selectionMode}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium cursor-pointer ${
                    selectionMode
                      ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                      : 'border-white/12 bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
                  }`}
                >
                  <CheckSquare className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                  Select
                </button>
              )}
              {onOpenChangePin && (
                <button
                  type="button"
                  onClick={onOpenChangePin}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-3 text-xs font-medium text-slate-200 hover:bg-white/[0.12] cursor-pointer"
                >
                  <KeyRound className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
                  Change PIN
                </button>
              )}
              {onLockVault && (
                <button
                  type="button"
                  onClick={onLockVault}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/18 px-3 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Lock
                </button>
              )}
            </div>
          </div>
        </div>

        {pinSavedMsg && (
          <p className="px-1 text-xs font-semibold text-emerald-300" role="status">
            {pinSavedMsg}
          </p>
        )}

        {children}

        {/* Bottom-Sheet Change PIN Modal */}
        {showChangePinModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Change Vault PIN"
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-md sm:items-center sm:p-4"
            onClick={closePinModal}
          >
            <div
              className="mx-sheet-enter glass-dock w-full max-w-sm rounded-t-3xl p-5 sm:rounded-3xl sm:p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  <h3 className="font-display text-base font-bold text-white">
                    Change Vault PIN
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closePinModal}
                  aria-label="Close PIN modal"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/12 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleChangePinSubmit} className="mt-4 space-y-4">
                <div>
                  <label
                    htmlFor="new-vault-pin"
                    className="block text-xs font-medium text-slate-200"
                  >
                    New 4-Digit PIN
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="new-vault-pin"
                      type={showNewPin ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={4}
                      value={newPinInput}
                      onChange={(e) => {
                        setPinModalError(null);
                        setNewPinInput(e.target.value.replace(/\D/g, ''));
                      }}
                      placeholder="Enter 4 digits"
                      className="glass-input h-11 w-full rounded-xl pl-3.5 pr-10 font-mono text-sm tracking-[0.25em] text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPin((prev) => !prev)}
                      aria-label={showNewPin ? 'Hide new PIN' : 'Show new PIN'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-300 hover:text-white cursor-pointer"
                    >
                      {showNewPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {pinModalError && (
                  <p className="text-xs font-medium text-rose-300" role="alert">
                    {pinModalError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closePinModal}
                    className="min-h-[40px] rounded-xl border border-white/12 bg-white/5 px-4 text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white shadow-md shadow-rose-600/25 hover:bg-rose-500 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Save PIN
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Bottom-Sheet Add Existing Library Files to Vault Picker */}
        {showLibraryPickerModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add files from library to Vault"
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-md sm:items-center sm:p-4"
            onClick={() => {
              setPickedIds(new Set());
              onCloseLibraryPickerModal();
            }}
          >
            <div
              className="mx-sheet-enter glass-dock flex max-h-[80vh] w-full max-w-lg flex-col rounded-t-3xl p-5 sm:rounded-3xl sm:p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-white">
                    Move Library Files to Vault
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Select videos or audio tracks to lock inside your Private Vault.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPickedIds(new Set());
                    onCloseLibraryPickerModal();
                  }}
                  aria-label="Close library picker"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/12 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-4 flex-1 space-y-2 overflow-y-auto pr-1">
                {publicLibraryItems.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-black/30 px-4 py-8 text-center text-xs text-slate-400">
                    No public library files available to move. Use &quot;Import to Vault&quot; in the bottom bar to add files directly from your device.
                  </div>
                ) : (
                  publicLibraryItems.map((item) => {
                    const checked = pickedIds.has(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => togglePicked(item.id)}
                        aria-pressed={checked}
                        className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                          checked
                            ? 'border-rose-400/60 bg-rose-500/15'
                            : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.08]'
                        }`}
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                            checked
                              ? 'border-rose-400 bg-rose-500 text-white'
                              : 'border-white/25 bg-black/40 text-transparent'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <Film className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-white">
                            {item.title}
                          </div>
                          <div className="truncate text-[11px] text-slate-400 tabular-nums">
                            {item.folder} · {formatFileSize(item.sizeBytes)} · {formatDuration(item.durationSec)}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="mt-4 flex items-center justify-end gap-2 border-t border-white/10 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setPickedIds(new Set());
                    onCloseLibraryPickerModal();
                  }}
                  className="min-h-[40px] rounded-xl border border-white/12 bg-white/5 px-4 text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pickedIds.size === 0}
                  onClick={() => {
                    onAddLibraryItemsToVault(Array.from(pickedIds));
                    setPickedIds(new Set());
                    onCloseLibraryPickerModal();
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white shadow-md shadow-rose-600/25 hover:bg-rose-500 disabled:opacity-45 cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Lock Selected ({pickedIds.size})
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-panel-enter mx-auto max-w-sm py-2 sm:py-6">
      <div className="relative overflow-hidden rounded-3xl border border-rose-500/20 bg-[#0B0D13] px-5 py-6 shadow-2xl sm:px-8 sm:py-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-24 h-44 bg-[radial-gradient(circle_at_center,rgba(244,63,94,0.16),transparent_70%)]"
        />

        <div className="relative flex flex-col items-center text-center">
          <div className="flex h-13 w-13 items-center justify-center rounded-2xl border border-rose-500/35 bg-rose-500/12 text-rose-300 shadow-lg shadow-rose-500/10 sm:h-14 sm:w-14">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-3.5 font-display text-xl font-bold text-white">
            Private Vault
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {itemCount} hidden {itemCount === 1 ? 'file' : 'files'}
            {isDefaultPin ? ' · Default PIN: 1234' : ' · PIN Protected'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="relative mt-5">
          {/* Animated 4-dot visual PIN indicator */}
          <div
            key={shakeTick}
            className={`flex items-center justify-center gap-4 py-1.5 ${
              shakeTick > 0 ? 'mx-pin-shake' : ''
            }`}
            aria-hidden="true"
          >
            {[0, 1, 2, 3].map((slot) => {
              const filled = slot < pinInput.length;
              return (
                <span
                  key={slot}
                  className={`h-3.5 w-3.5 rounded-full transition-all duration-150 ${
                    filled
                      ? 'scale-115 bg-rose-500 shadow-[0_0_12px_rgba(244,63,94,0.7)]'
                      : errorMsg
                        ? 'border border-rose-400/70 bg-rose-500/20'
                        : 'border border-white/25 bg-white/10'
                  }`}
                />
              );
            })}
          </div>

          <div className="mt-3">
            <label htmlFor="vault-pin-input" className="sr-only">
              4-digit Vault PIN
            </label>
            <input
              id="vault-pin-input"
              type="password"
              inputMode="numeric"
              maxLength={4}
              disabled={lockoutSecondsLeft > 0 || isVerifying}
              value={pinInput}
              onChange={(e) => {
                if (lockoutSecondsLeft > 0 || isVerifying) return;
                setErrorMsg(null);
                const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                setPinInput(digits);
                if (digits.length === 4) {
                  void evaluateCompletePin(digits);
                }
              }}
              placeholder={lockoutSecondsLeft > 0 ? `Locked (${lockoutSecondsLeft}s)` : 'Type or tap 4 digits'}
              className="glass-input h-10 w-full rounded-xl text-center font-mono text-sm tracking-[0.4em] text-white placeholder:tracking-normal placeholder:text-slate-500 focus:outline-none disabled:opacity-50"
            />
          </div>

          <div className="mt-2 min-h-[18px] text-center">
            {lockoutSecondsLeft > 0 ? (
              <p className="text-xs font-medium text-amber-300" role="alert">
                Too many failed attempts. Try again in {lockoutSecondsLeft}s.
              </p>
            ) : errorMsg ? (
              <p className="text-xs font-medium text-rose-300" role="alert">
                {errorMsg}
              </p>
            ) : null}
          </div>

          {/* Anodized Carbon Keypad */}
          <div className="mt-2 grid grid-cols-3 gap-2 sm:mt-3 sm:gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                disabled={lockoutSecondsLeft > 0 || isVerifying}
                onClick={() => handleDigit(digit)}
                className="flex h-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.04] font-display text-lg font-semibold text-white transition-all duration-150 hover:border-rose-400/45 hover:bg-white/[0.09] active:scale-[0.94] disabled:opacity-40 cursor-pointer tabular-nums"
              >
                {digit}
              </button>
            ))}

            <button
              type="button"
              disabled={lockoutSecondsLeft > 0 || isVerifying}
              onClick={() => {
                setPinInput('');
                setErrorMsg(null);
              }}
              className="flex h-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-black/40 text-xs font-medium text-slate-300 transition-all duration-150 hover:bg-white/10 hover:text-white active:scale-[0.95] disabled:opacity-40 cursor-pointer"
            >
              Clear
            </button>

            <button
              type="button"
              disabled={lockoutSecondsLeft > 0 || isVerifying}
              onClick={() => handleDigit('0')}
              className="flex h-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.04] font-display text-lg font-semibold text-white transition-all duration-150 hover:border-rose-400/45 hover:bg-white/[0.09] active:scale-[0.94] disabled:opacity-40 cursor-pointer tabular-nums"
            >
              0
            </button>

            <button
              type="button"
              disabled={lockoutSecondsLeft > 0 || isVerifying}
              onClick={handleBackspace}
              aria-label="Backspace PIN digit"
              className="flex h-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-black/40 text-slate-200 transition-all duration-150 hover:bg-white/10 hover:text-white active:scale-[0.95] disabled:opacity-40 cursor-pointer"
            >
              <Delete className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <button
            type="submit"
            disabled={lockoutSecondsLeft > 0 || isVerifying}
            className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-rose-600 text-xs font-semibold text-white shadow-lg shadow-rose-600/20 transition-all duration-150 hover:bg-rose-500 active:scale-[0.98] disabled:opacity-45 cursor-pointer"
          >
            <LockOpen className="h-4 w-4" aria-hidden="true" />
            {lockoutSecondsLeft > 0 ? `Locked (${lockoutSecondsLeft}s)` : 'Unlock Vault'}
          </button>

          {!isDefaultPin && (
            <div className="mt-3 text-center">
              {confirmResetPin ? (
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void onUpdatePin('1234');
                      setPinInput('');
                      setErrorMsg(null);
                      setLockoutSecondsLeft(0);
                      setConfirmResetPin(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/30 cursor-pointer"
                  >
                    Confirm Reset to 1234
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetPin(false)}
                    className="text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResetPin(true)}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 transition-colors hover:text-rose-300 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  Forgot PIN? Reset to 1234
                </button>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
