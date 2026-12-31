import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Eye, EyeOff, Loader2, Lock, Mail, User as UserIcon, X } from 'lucide-react';
import { AetherisLogo } from './AetherisLogo';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onGoogleSignIn: () => Promise<void>;
  onEmailSignIn: (email: string, password: string) => Promise<void>;
  onEmailSignUp: (name: string, email: string, password: string) => Promise<void>;
  loading: boolean;
  notice?: string | null;
}

type AuthTab = 'signin' | 'signup';

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  onClose,
  onGoogleSignIn,
  onEmailSignIn,
  onEmailSignUp,
  loading,
  notice,
}) => {
  const [tab, setTab] = useState<AuthTab>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const busy = loading || localBusy;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setInfoMsg(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  const handleGoogleClick = async () => {
    setError(null);
    setInfoMsg(null);
    try {
      await onGoogleSignIn();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message.includes('popup')
          ? 'Sign-in pop-up was blocked or closed. Please allow pop-ups and try again.'
          : 'Unable to complete Google sign-in right now. Please try again.',
      );
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (tab === 'signup') {
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        setError('Password must include at least one letter and one number.');
        return;
      }
    } else if (!password) {
      setError('Please enter your password.');
      return;
    }

    setLocalBusy(true);
    try {
      if (tab === 'signin') {
        await onEmailSignIn(trimmedEmail, password);
      } else {
        await onEmailSignUp(name.trim(), trimmedEmail, password);
      }
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setLocalBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="auth-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#040712]/65 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) onClose();
          }}
        >
          <motion.div
            key="auth-card"
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="relative max-h-[92dvh] w-full max-w-[430px] overflow-hidden overflow-y-auto overscroll-contain rounded-[26px] border border-[#0B1B3B]/10 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_24px_64px_rgba(0,0,0,0.42)] backdrop-blur-xl dark:border-white/[0.12] dark:bg-[#080E20]/96"
          >
            <div className="relative h-24 w-full overflow-hidden bg-[#050914]">
              <img
                src="/aetheris-banner.jpg"
                alt="Aetheris AI banner"
                className="h-full w-full object-cover object-right opacity-90"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#050914]/90 via-[#050914]/55 to-transparent" />
              <div className="absolute inset-0 flex items-center px-6">
                <AetherisLogo size={34} className="[&_span:last-child]:text-white [&_span:last-child]:bg-none" />
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                aria-label="Close sign-in dialog"
                className="absolute right-3.5 top-3.5 rounded-full border border-white/20 bg-black/35 p-1.5 text-white/90 backdrop-blur-md transition-colors hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 pt-5 sm:p-7 sm:pt-5">
            <div className="flex flex-col items-center text-center">
              <h2
                id="auth-modal-title"
                className="font-display text-[1.35rem] font-bold tracking-tight text-[#0B1B3B] dark:text-white"
              >
                {tab === 'signin' ? 'Welcome back' : 'Create your account'}
              </h2>
              <p className="mt-1 text-[13px] leading-relaxed text-[#4A5D80] dark:text-slate-300/90">
                {tab === 'signin'
                  ? 'Sign in with email or Google to access your workspace.'
                  : 'Sync conversations, folders, and preferences securely.'}
              </p>
            </div>

            {/* Animated segmented pill tabs */}
            <div className="mt-5 grid grid-cols-2 rounded-2xl border border-[#0B1B3B]/8 bg-[#F0F5FC] p-1 dark:border-white/[0.08] dark:bg-white/[0.04]">
              {(
                [
                  { id: 'signin', label: 'Sign In' },
                  { id: 'signup', label: 'Create Account' },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setError(null);
                      setInfoMsg(null);
                    }}
                    className={`relative h-9 rounded-xl font-display text-xs font-semibold transition-colors ${
                      active
                        ? 'text-white'
                        : 'text-[#4A5D80] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="auth-tab-pill"
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="absolute inset-0 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] shadow-[0_4px_14px_rgba(37,99,235,0.35)]"
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {(notice || error) && (
              <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-800 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-200">
                {error || notice}
              </p>
            )}
            {infoMsg && (
              <p className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs leading-relaxed text-blue-900 dark:border-blue-500/30 dark:bg-blue-950/40 dark:text-blue-200">
                {infoMsg}
              </p>
            )}

            {/* Email & Password Form */}
            <form onSubmit={handleEmailSubmit} className="mt-4 space-y-3" noValidate>
              {tab === 'signup' && (
                <div>
                  <label
                    htmlFor="auth-name"
                    className="mb-1 block text-xs font-medium text-[#314466] dark:text-slate-300"
                  >
                    Full name
                  </label>
                  <div className="relative">
                    <UserIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7B8EAD]" />
                    <input
                      id="auth-name"
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Rohit Roy"
                      className="h-11 w-full rounded-xl border border-[#0B1B3B]/12 bg-[#F7FAFE] pl-10 pr-3.5 text-sm text-[#0B1B3B] placeholder-[#7B8EAD] transition-all focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 dark:border-white/12 dark:bg-white/[0.05] dark:text-white dark:placeholder-slate-500 dark:focus:border-blue-400 dark:focus:bg-white/[0.08]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="mb-1 block text-xs font-medium text-[#314466] dark:text-slate-300"
                >
                  Email address
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7B8EAD]" />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="h-11 w-full rounded-xl border border-[#0B1B3B]/12 bg-[#F7FAFE] pl-10 pr-3.5 text-sm text-[#0B1B3B] placeholder-[#7B8EAD] transition-all focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 dark:border-white/12 dark:bg-white/[0.05] dark:text-white dark:placeholder-slate-500 dark:focus:border-blue-400 dark:focus:bg-white/[0.08]"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-[#314466] dark:text-slate-300"
                  >
                    Password
                  </label>
                  {tab === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setInfoMsg(
                          'If you signed up with Google, use Google Sign-In below. For email accounts, signed-in users can change their password directly in Settings.',
                        );
                      }}
                      className="text-[11px] font-medium text-[#2563EB] hover:underline dark:text-sky-300"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7B8EAD]" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={tab === 'signin' ? 'current-password' : 'new-password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={tab === 'signin' ? 'Enter your password' : 'Min 8 chars, letters & numbers'}
                    className="h-11 w-full rounded-xl border border-[#0B1B3B]/12 bg-[#F7FAFE] pl-10 pr-10 text-sm text-[#0B1B3B] placeholder-[#7B8EAD] transition-all focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 dark:border-white/12 dark:bg-white/[0.05] dark:text-white dark:placeholder-slate-500 dark:focus:border-blue-400 dark:focus:bg-white/[0.08]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#7B8EAD] hover:text-[#0B1B3B] dark:hover:text-white"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] via-[#2563EB] to-[#6366F1] font-display text-sm font-semibold text-white shadow-[0_8px_24px_rgba(37,99,235,0.34)] transition-all hover:brightness-110 disabled:opacity-60"
              >
                {localBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {tab === 'signin'
                    ? localBusy
                      ? 'Signing in...'
                      : 'Sign in with Email'
                    : localBusy
                      ? 'Creating account...'
                      : 'Create Account'}
                </span>
              </button>
            </form>

            {/* Divider */}
            <div className="my-4 flex items-center gap-3 text-[11px] font-medium uppercase tracking-wider text-[#7B8EAD] dark:text-slate-400">
              <span className="h-px flex-1 bg-[#0B1B3B]/10 dark:bg-white/10" />
              <span>or</span>
              <span className="h-px flex-1 bg-[#0B1B3B]/10 dark:bg-white/10" />
            </div>

            <button
              type="button"
              onClick={handleGoogleClick}
              disabled={busy}
              className="gsi-material-button w-full disabled:opacity-60"
            >
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {loading ? 'Connecting...' : 'Continue with Google'}
                </span>
              </div>
            </button>

            <p className="mt-4 text-center text-[11.5px] leading-snug text-[#4A5D80] dark:text-slate-400">
              You can also chat as a guest.{' '}
              <span className="block pt-0.5 font-semibold text-[#1D4ED8] dark:text-sky-300">
                Made by Rohit Roy · PM Shri Jawahar Navodaya Vidyalaya, Class VIII
              </span>
            </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
