import React, { useState } from 'react';
import {
  Check,
  Delete,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LockOpen,
  ShieldCheck,
} from 'lucide-react';
import { validatePinCode } from '../utils/playerState';
import { formatFileSize } from '../utils/subtitles';

interface VaultGateProps {
  expectedPin: string;
  isUnlocked: boolean;
  itemCount?: number;
  totalSizeBytes?: number;
  onUnlock: () => void;
  onLock: () => void;
  onUpdatePin: (newPin: string) => void;
  children: React.ReactNode;
}

export function VaultGate({
  expectedPin,
  isUnlocked,
  itemCount = 0,
  totalSizeBytes = 0,
  onUnlock,
  onLock,
  onUpdatePin,
  children,
}: VaultGateProps) {
  const [pinInput, setPinInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeTick, setShakeTick] = useState(0);
  const [showChangePin, setShowChangePin] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [pinSavedMsg, setPinSavedMsg] = useState<string | null>(null);

  const triggerPinError = (message: string) => {
    setErrorMsg(message);
    setPinInput('');
    setShakeTick((prev) => prev + 1);
  };

  const evaluateCompletePin = (candidate: string) => {
    if (candidate === expectedPin) {
      setErrorMsg(null);
      setPinInput('');
      onUnlock();
    } else {
      triggerPinError('Incorrect PIN. Default PIN is 1234.');
    }
  };

  const handleDigit = (digit: string) => {
    setErrorMsg(null);
    if (pinInput.length < 4) {
      const next = pinInput + digit;
      setPinInput(next);
      if (next.length === 4) {
        evaluateCompletePin(next);
      }
    }
  };

  const handleBackspace = () => {
    setErrorMsg(null);
    setPinInput((prev) => prev.slice(0, -1));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validatePinCode(pinInput)) {
      triggerPinError('Enter your 4-digit PIN.');
      return;
    }
    evaluateCompletePin(pinInput);
  };

  const handleChangePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validatePinCode(newPinInput)) {
      setPinSavedMsg('New PIN must be exactly 4 digits.');
      return;
    }
    onUpdatePin(newPinInput);
    setNewPinInput('');
    setShowChangePin(false);
    setShowNewPin(false);
    setPinSavedMsg('Vault PIN updated successfully.');
  };

  if (isUnlocked) {
    return (
      <div className="mx-panel-enter space-y-6">
        <div className="rounded-2xl border border-white/[0.07] bg-[#11151E]">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-6">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-blue-500/25 bg-blue-500/10 text-blue-400">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-base font-semibold text-white">
                    Private Vault
                  </h2>
                  <span className="font-mono text-[11px] font-medium text-blue-400 tabular-nums">
                    {itemCount} {itemCount === 1 ? 'file' : 'files'}
                    {totalSizeBytes > 0 ? ` · ${formatFileSize(totalSizeBytes)}` : ''}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-400">
                  Hidden from Folders, Videos, and Music libraries until you unhide them.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowChangePin((prev) => !prev);
                  setPinSavedMsg(null);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3.5 text-xs font-medium text-slate-200 transition-all duration-150 hover:border-white/[0.16] hover:bg-[#1D2434] active:scale-[0.97] cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                Change PIN
              </button>
              <button
                type="button"
                onClick={onLock}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Lock Vault
              </button>
            </div>
          </div>

          {showChangePin && (
            <form
              onSubmit={handleChangePinSubmit}
              className="mx-panel-enter flex flex-wrap items-end gap-3 border-t border-white/[0.06] bg-[#0D1017]/60 px-5 py-4 sm:px-6"
            >
              <div>
                <label
                  htmlFor="new-vault-pin"
                  className="block text-xs font-medium text-slate-300"
                >
                  New 4-Digit PIN
                </label>
                <div className="relative mt-1.5 w-44">
                  <input
                    id="new-vault-pin"
                    type={showNewPin ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={4}
                    value={newPinInput}
                    onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="e.g. 4321"
                    className="h-10 w-full rounded-xl border border-white/[0.08] bg-[#171C28] pl-3.5 pr-9 font-mono text-sm tracking-[0.25em] text-white focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPin((prev) => !prev)}
                    aria-label={showNewPin ? 'Hide new PIN' : 'Show new PIN'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showNewPin ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-500 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Save PIN
              </button>
            </form>
          )}
        </div>

        {pinSavedMsg && (
          <p className="px-1 text-xs font-medium text-blue-400" role="status">
            {pinSavedMsg}
          </p>
        )}

        {children}
      </div>
    );
  }

  return (
    <div className="mx-panel-enter mx-auto max-w-sm py-1 sm:py-6">
      <div className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[#11151E] px-5 py-6 shadow-2xl shadow-black/50 sm:px-8 sm:py-8">
        {/* Subtle atmospheric top glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-24 h-44 bg-[radial-gradient(circle_at_center,rgba(37,99,235,0.18),transparent_70%)]"
        />

        <div className="relative flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-500/25 bg-gradient-to-b from-blue-500/20 to-blue-600/5 text-blue-400 shadow-inner sm:h-14 sm:w-14">
            <Lock className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-3 font-display text-xl font-bold text-white sm:mt-4">
            Private Vault
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Enter 4-digit PIN to decrypt hidden media · Default 1234
          </p>
        </div>

        <form onSubmit={handleSubmit} className="relative mt-5 sm:mt-6">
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
                      ? 'scale-110 bg-blue-500 shadow-[0_0_12px_rgba(59,130,246,0.65)]'
                      : errorMsg
                        ? 'border border-rose-500/60 bg-rose-500/15'
                        : 'border border-slate-600 bg-[#171C28]'
                  }`}
                />
              );
            })}
          </div>

          {/* Direct keyboard PIN input (accessible & compact) */}
          <div className="mt-3">
            <label htmlFor="vault-pin-input" className="sr-only">
              4-digit Vault PIN
            </label>
            <input
              id="vault-pin-input"
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={pinInput}
              onChange={(e) => {
                setErrorMsg(null);
                const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                setPinInput(digits);
                if (digits.length === 4) {
                  evaluateCompletePin(digits);
                }
              }}
              placeholder="Type or tap 4 digits"
              className="h-10 w-full rounded-xl border border-white/[0.06] bg-[#0B0E14] text-center font-mono text-sm tracking-[0.4em] text-slate-200 placeholder:tracking-normal placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none"
            />
          </div>

          <div className="mt-2 min-h-[18px] text-center">
            {errorMsg && (
              <p className="text-xs font-medium text-rose-400" role="alert">
                {errorMsg}
              </p>
            )}
          </div>

          {/* Sleek tactile biometric keypad */}
          <div className="mt-2 grid grid-cols-3 gap-2 sm:mt-3 sm:gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleDigit(digit)}
                className="flex h-12 items-center justify-center rounded-2xl border border-white/[0.06] bg-[#171C28] font-display text-lg font-semibold text-white transition-all duration-150 hover:border-white/[0.14] hover:bg-[#1E2536] active:scale-[0.94] cursor-pointer tabular-nums sm:h-13"
              >
                {digit}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                setPinInput('');
                setErrorMsg(null);
              }}
              className="flex h-12 items-center justify-center rounded-2xl border border-white/[0.05] bg-[#121620] text-xs font-medium text-slate-400 transition-all duration-150 hover:border-white/[0.12] hover:text-white active:scale-[0.95] cursor-pointer sm:h-13"
            >
              Clear
            </button>

            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="flex h-12 items-center justify-center rounded-2xl border border-white/[0.06] bg-[#171C28] font-display text-lg font-semibold text-white transition-all duration-150 hover:border-white/[0.14] hover:bg-[#1E2536] active:scale-[0.94] cursor-pointer tabular-nums sm:h-13"
            >
              0
            </button>

            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Backspace PIN digit"
              className="flex h-12 items-center justify-center rounded-2xl border border-white/[0.05] bg-[#121620] text-slate-300 transition-all duration-150 hover:border-white/[0.12] hover:text-white active:scale-[0.95] cursor-pointer sm:h-13"
            >
              <Delete className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <button
            type="submit"
            className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 text-xs font-semibold text-white shadow-md shadow-blue-600/20 transition-all duration-150 hover:bg-blue-500 active:scale-[0.98] cursor-pointer"
          >
            <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Unlock Vault
          </button>
        </form>
      </div>
    </div>
  );
}
