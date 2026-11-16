import React, { useState } from 'react';
import { Lock, LockOpen, ShieldCheck } from 'lucide-react';
import { validatePinCode } from '../utils/playerState';

interface VaultGateProps {
  expectedPin: string;
  isUnlocked: boolean;
  onUnlock: () => void;
  onLock: () => void;
  onUpdatePin: (newPin: string) => void;
  children: React.ReactNode;
}

export function VaultGate({
  expectedPin,
  isUnlocked,
  onUnlock,
  onLock,
  onUpdatePin,
  children,
}: VaultGateProps) {
  const [pinInput, setPinInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showChangePin, setShowChangePin] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const [pinSavedMsg, setPinSavedMsg] = useState<string | null>(null);

  const handleDigit = (digit: string) => {
    setErrorMsg(null);
    if (pinInput.length < 4) {
      const next = pinInput + digit;
      setPinInput(next);
      if (next.length === 4) {
        if (next === expectedPin) {
          setPinInput('');
          onUnlock();
        } else {
          setErrorMsg('Incorrect PIN. Default demo PIN is 1234.');
          setPinInput('');
        }
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validatePinCode(pinInput)) {
      setErrorMsg('Enter a 4-digit numeric PIN.');
      return;
    }
    if (pinInput === expectedPin) {
      setErrorMsg(null);
      setPinInput('');
      onUnlock();
    } else {
      setErrorMsg('Incorrect PIN. Default demo PIN is 1234.');
      setPinInput('');
    }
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
    setPinSavedMsg('Vault PIN updated.');
  };

  if (isUnlocked) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#161A22] px-5 py-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-blue-400" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Private Vault Unlocked
              </h2>
              <p className="text-xs text-slate-400">
                Hidden media stays excluded from Videos, Folders, and Music tabs.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowChangePin((prev) => !prev);
                setPinSavedMsg(null);
              }}
              className="min-h-[40px] rounded-lg border border-slate-700 px-3.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 cursor-pointer"
            >
              Change PIN
            </button>
            <button
              type="button"
              onClick={onLock}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-800 px-3.5 text-xs font-medium text-white transition-colors hover:bg-slate-700 cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Lock Vault
            </button>
          </div>
        </div>

        {pinSavedMsg && (
          <p className="text-xs font-medium text-blue-400" role="status">
            {pinSavedMsg}
          </p>
        )}

        {showChangePin && (
          <form
            onSubmit={handleChangePinSubmit}
            className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-[#161A22] p-4"
          >
            <div>
              <label
                htmlFor="new-vault-pin"
                className="block text-xs font-medium text-slate-300"
              >
                New 4-Digit PIN
              </label>
              <input
                id="new-vault-pin"
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={newPinInput}
                onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 4321"
                className="mt-1.5 h-10 w-40 rounded-lg border border-slate-700 bg-[#0D0F14] px-3 font-mono text-sm text-white focus:border-blue-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="h-10 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 cursor-pointer"
            >
              Save PIN
            </button>
          </form>
        )}

        {children}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-slate-800 bg-[#161A22] p-6 sm:p-8">
      <div className="flex flex-col items-center text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </div>
        <h2 className="mt-4 font-display text-lg font-semibold text-white">
          Unlock Private Vault
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Enter your 4-digit PIN to view encrypted private videos. Default PIN: 1234
        </p>
      </div>

      <form onSubmit={handleSubmit} className="mt-6 space-y-5">
        <div>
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
              setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
            }}
            placeholder="••••"
            className="h-12 w-full rounded-xl border border-slate-700 bg-[#0D0F14] text-center font-mono text-xl tracking-[0.6em] text-white focus:border-blue-500 focus:outline-none"
          />
        </div>

        {errorMsg && (
          <p className="text-center text-xs font-medium text-rose-400" role="alert">
            {errorMsg}
          </p>
        )}

        <div className="grid grid-cols-3 gap-2.5">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => handleDigit(digit)}
              className="h-12 rounded-xl border border-slate-800 bg-[#0D0F14] font-mono text-base font-semibold text-slate-100 transition-colors hover:border-slate-700 hover:bg-slate-800 cursor-pointer"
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
            className="h-12 rounded-xl border border-slate-800 bg-[#0D0F14] text-xs font-medium text-slate-400 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => handleDigit('0')}
            className="h-12 rounded-xl border border-slate-800 bg-[#0D0F14] font-mono text-base font-semibold text-slate-100 transition-colors hover:border-slate-700 hover:bg-slate-800 cursor-pointer"
          >
            0
          </button>
          <button
            type="submit"
            className="inline-flex h-12 items-center justify-center gap-1.5 rounded-xl bg-blue-600 text-xs font-semibold text-white transition-colors hover:bg-blue-500 cursor-pointer"
          >
            <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Unlock
          </button>
        </div>
      </form>
    </div>
  );
}
