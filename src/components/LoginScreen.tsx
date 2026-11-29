import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ArrowRight, KeyRound, Sun, Moon } from 'lucide-react';
import { UserRole, SessionState } from '../types/studio';
import {
  completePasswordRecovery,
  loginWithPortal,
  sendPasswordRecovery,
} from '../lib/supabaseCloud';
import { YaraLogo } from './YaraLogo';

interface LoginScreenProps {
  supabaseConfigured: boolean;
  isRecoveryMode: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onAuthenticated: (session: SessionState) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  supabaseConfigured,
  isRecoveryMode,
  theme,
  onToggleTheme,
  onAuthenticated,
}) => {
  const [portal, setPortal] = useState<UserRole>('admin');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showForgot, setShowForgot] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session = await loginWithPortal(identifier, password, portal);
      onAuthenticated(session);
    } catch (err: any) {
      setError(err?.message || 'Sign in failed. Verify your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRecoveryNotice(null);
    setLoading(true);
    try {
      await sendPasswordRecovery(recoveryEmail);
      setRecoveryNotice('Password reset link sent. Check your inbox.');
    } catch (err: any) {
      setError(err?.message || 'Could not send reset email.');
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const session = await completePasswordRecovery(newPassword);
      onAuthenticated(session);
    } catch (err: any) {
      setError(err?.message || 'Could not update password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-8 bg-[var(--yara-bg)] text-[var(--yara-ink)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--yara-border)] bg-[var(--yara-bg-elevated)] p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center justify-between gap-4 mb-6">
          <YaraLogo studioName={portal === 'admin' ? 'YARA OFFICIAL' : 'YARA DESIGNER'} />
          <button
            type="button"
            onClick={onToggleTheme}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[var(--yara-border)] bg-[var(--yara-surface)] text-[var(--yara-ink)] hover:border-[var(--yara-border-strong)] transition-colors"
            aria-label="Toggle studio theme"
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>

        <p className="text-xs text-[var(--yara-ink-muted)] mb-5">
          {isRecoveryMode
            ? 'Set a new password for your YARA Studio Tracker account.'
            : 'Studio Tracker · Cloud sign in'}
        </p>

        {!supabaseConfigured && (
          <div className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-200">
            <strong className="block font-semibold text-amber-100 mb-1">
              Supabase environment configuration required
            </strong>
            Add <code className="font-mono-num">SUPABASE_URL</code>,{' '}
            <code className="font-mono-num">SUPABASE_ANON_KEY</code>, and{' '}
            <code className="font-mono-num">SUPABASE_SERVICE_ROLE_KEY</code> in{' '}
            <strong>Settings → Secrets</strong> to connect your live YARA database.
          </div>
        )}

        {isRecoveryMode ? (
          <form onSubmit={handleCompleteRecovery} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
                New Password
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                required
                placeholder="At least 8 characters"
                className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm text-[var(--yara-ink)] focus:outline-none focus:border-[var(--yara-ink)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
                Confirm New Password
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={8}
                required
                placeholder="Repeat password"
                className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm text-[var(--yara-ink)] focus:outline-none focus:border-[var(--yara-ink)]"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-400">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !supabaseConfigured}
              className="w-full min-h-[46px] rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] font-semibold text-sm flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              <KeyRound size={16} />
              <span>{loading ? 'Updating...' : 'Save New Password'}</span>
            </button>
          </form>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border border-[var(--yara-border)] bg-[var(--yara-surface)] mb-5">
              {(['admin', 'designer'] as UserRole[]).map((r) => {
                const active = portal === r;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      setPortal(r);
                      setError(null);
                    }}
                    className={`min-h-[42px] rounded-lg text-xs font-bold tracking-wide transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[var(--yara-accent)] text-[var(--yara-accent-ink)]'
                        : 'text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)]'
                    }`}
                  >
                    {r === 'admin' ? 'YARA OFFICIAL' : 'DESIGNER'}
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
                  {portal === 'admin' ? 'Administrator User ID or Email' : 'Designer User ID'}
                </label>
                <input
                  type="text"
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={
                    portal === 'admin' ? 'admin or studio@yaraofficial.com' : 'designer_id'
                  }
                  required
                  className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3.5 text-sm text-[var(--yara-ink)] focus:outline-none focus:border-[var(--yara-ink)]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--yara-ink-muted)] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    required
                    className="w-full min-h-[44px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] pl-3.5 pr-11 text-sm text-[var(--yara-ink)] focus:outline-none focus:border-[var(--yara-ink)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)]"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-400">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !supabaseConfigured}
                className="w-full min-h-[46px] rounded-xl bg-[var(--yara-accent)] text-[var(--yara-accent-ink)] font-semibold text-sm flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                <Lock size={15} />
                <span>{loading ? 'Signing in...' : 'Sign In'}</span>
                <ArrowRight size={15} />
              </button>
            </form>

            {portal === 'admin' && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => {
                    setShowForgot((v) => !v);
                    setError(null);
                    setRecoveryNotice(null);
                  }}
                  className="w-full py-2 text-xs text-[var(--yara-ink-muted)] hover:text-[var(--yara-ink)] underline"
                >
                  {showForgot ? 'Hide password recovery' : 'Forgot administrator password?'}
                </button>

                {showForgot && (
                  <form
                    onSubmit={handleForgotSubmit}
                    className="mt-3 rounded-xl border border-[var(--yara-border)] bg-[var(--yara-surface)] p-3.5 space-y-3"
                  >
                    <label className="block text-xs text-[var(--yara-ink-muted)]">
                      Enter your administrator Supabase email
                    </label>
                    <input
                      type="email"
                      required
                      value={recoveryEmail}
                      onChange={(e) => setRecoveryEmail(e.target.value)}
                      placeholder="admin@yaraofficial.com"
                      className="w-full min-h-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-input-bg)] px-3 text-sm text-[var(--yara-ink)] focus:outline-none focus:border-[var(--yara-ink)]"
                    />
                    {recoveryNotice && (
                      <p className="text-xs text-emerald-400">{recoveryNotice}</p>
                    )}
                    <button
                      type="submit"
                      disabled={loading || !supabaseConfigured}
                      className="w-full min-h-[42px] rounded-xl border border-[var(--yara-border-strong)] bg-[var(--yara-bg-elevated)] text-xs font-semibold text-[var(--yara-ink)] hover:bg-[var(--yara-accent)] hover:text-[var(--yara-accent-ink)] transition-colors"
                    >
                      Send Reset Link
                    </button>
                  </form>
                )}
              </div>
            )}

            <p className="mt-5 text-[11px] text-center text-[var(--yara-ink-muted)]">
              {portal === 'admin'
                ? 'Use your administrator User ID or Supabase email with your password.'
                : 'Use the User ID and password given by YARA OFFICIAL.'}
            </p>
          </>
        )}
      </div>
    </div>
  );
};
