import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Eye, EyeOff, Loader2, ShieldCheck, RefreshCw, SlidersHorizontal } from 'lucide-react';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
} from 'firebase/auth';
import { auth } from '../../firebase';
import { Input, UI, Logo } from '../Common';
import { cn } from '../../utils/utils';
import { CigaretteGauge } from '../gauges/Gauges';
import { mapAuthError } from '../../utils/errorHandlers';
import { RegistryService } from '../../services/registryService';
import { AUTH_INTENT_KEY, prefersAuthRedirect } from '../../utils/platform';
import { sanitizeString } from '../../utils/security';
import { useKeyboardInset } from '../../hooks/useKeyboardInset';

const MIN_PASSWORD_LENGTH = 12;

const BrandedShowcase = React.memo(({ accent }) => (
  <div className="relative flex flex-col justify-between h-full w-full max-w-md mx-auto py-12 px-8">
    <Logo size="md" />

    <div className="space-y-8 my-auto py-10">
      <div className="space-y-3">
        <h2 className="text-3xl xl:text-4xl font-bold tracking-[-0.03em] text-white leading-[1.15]">
          The numbers that matter <span style={{ color: accent }}>today.</span>
        </h2>
        <p className="text-sm text-neutral-400 leading-relaxed max-w-sm">
          Track daily counts, limits, spend, and streaks without clutter — private and synced in realtime across web and Android.
        </p>
      </div>

      {/* Minimal live-style preview frame */}
      <div className="p-5 rounded-card bg-bg-card border border-white/[0.08] space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-white">Cigarettes</span>
          <span className="text-xs font-medium text-neutral-300 px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] tabular-nums">
            20/day
          </span>
        </div>
        <CigaretteGauge count={7} limit={20} type="CIGARETTE" size="md" isLimitReached={false} />
        <div className="flex items-baseline justify-between text-xs pt-1">
          <span className="font-bold text-lg text-white tabular-nums">
            7 <span className="text-xs font-medium text-neutral-400">logged</span>
          </span>
          <span className="text-neutral-400 tabular-nums">13 left today</span>
        </div>
      </div>

      <ul className="space-y-2.5 text-xs text-neutral-400">
        <li className="flex items-center gap-2.5">
          <SlidersHorizontal size={14} className="text-accent shrink-0" aria-hidden="true" />
          Dated daily records with custom day-start rollover
        </li>
        <li className="flex items-center gap-2.5">
          <RefreshCw size={14} className="text-accent shrink-0" aria-hidden="true" />
          Realtime sync between PWA and native Android
        </li>
        <li className="flex items-center gap-2.5">
          <ShieldCheck size={14} className="text-accent shrink-0" aria-hidden="true" />
          Owner-only data isolation with JSON &amp; CSV export
        </li>
      </ul>
    </div>

    <p className="text-xs text-neutral-400">
      Private personal habit registry
    </p>
  </div>
));

export const AuthScreen = React.memo(({ accent = '#FF5F5F' }) => {
  const [mode, setMode] = useState('LOGIN');
  const [e, setE] = useState('');
  const [p, setP] = useState('');
  const [n, setN] = useState('');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState({ t: '', c: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const keyboardInset = useKeyboardInset();

  useEffect(() => {
    const online = () => setIsOnline(true);
    const offline = () => setIsOnline(false);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, []);

  const handle = async () => {
    if (!isOnline) {
      setMsg({ t: 'FAULT', c: 'You’re offline. Reconnect to continue.' });
      return;
    }
    setLoading(true); setMsg({ t: '', c: '' });
    try {
      if (mode === 'REGISTER' && p.length < MIN_PASSWORD_LENGTH) {
        setMsg({ t: 'FAULT', c: mapAuthError({ code: 'auth/weak-password' }, 'register') });
        return;
      }
      if (mode === 'LOGIN') {
        await signInWithEmailAndPassword(auth, e.trim(), p);
      } else if (mode === 'REGISTER') {
        const displayName = sanitizeString(n);
        const c = await createUserWithEmailAndPassword(auth, e.trim(), p);
        await updateProfile(c.user, { displayName });
        await RegistryService.ensureUserDocument(c.user.uid, {
          name: displayName,
          accent: accent || '#FF5F5F',
        });
      } else {
        await sendPasswordResetEmail(auth, e.trim());
        setMsg({ t: 'SUCCESS', c: mapAuthError(null, 'reset') });
      }
    } catch (err) {
      const ctx = mode === 'REGISTER' ? 'register' : mode === 'RESET' ? 'reset' : 'login';
      if (mode === 'RESET') {
        setMsg({ t: 'SUCCESS', c: mapAuthError(null, 'reset') });
      } else {
        setMsg({ t: 'FAULT', c: mapAuthError(err, ctx) });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    if (!isOnline) {
      setMsg({ t: 'FAULT', c: 'You’re offline. Reconnect to continue.' });
      return;
    }
    setLoading(true); setMsg({ t: '', c: '' });
    try {
      const provider = new GoogleAuthProvider();
      if (prefersAuthRedirect()) {
        sessionStorage.setItem(AUTH_INTENT_KEY, 'google-login');
        await signInWithRedirect(auth, provider);
        return;
      }
      const result = await signInWithPopup(auth, provider);
      await RegistryService.ensureUserDocument(result.user.uid, {
        name: result.user.displayName || '',
      });
    } catch (err) {
      if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') {
        setMsg({ t: '', c: '' });
      } else {
        setMsg({ t: 'FAULT', c: mapAuthError(err, 'login') });
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <main
      className="flex flex-col items-stretch min-h-screen min-h-dvh relative overflow-x-clip bg-bg-base text-white font-inter antialiased lg:flex-row"
      style={{ '--accent': accent }}
    >
      <h1 className="sr-only">
        {mode === 'LOGIN' ? 'Sign in' : mode === 'REGISTER' ? 'Create account' : 'Reset password'}
      </h1>

      {/* Left Column: Product Showcase (Desktop) */}
      <div className="hidden lg:flex flex-1 flex-col bg-bg-panel relative border-r border-white/[0.08] overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full blur-[120px] opacity-[0.12]"
          style={{ backgroundColor: accent }}
        />
        <BrandedShowcase accent={accent} />
      </div>

      {/* Right Column: Auth Form */}
      <div
        className="flex-1 flex flex-col items-center justify-center px-5 py-10 sm:p-10 relative z-10 bg-bg-base"
        style={{ paddingBottom: `max(2rem, env(safe-area-inset-bottom), ${keyboardInset + 16}px)` }}
      >
        <div className="w-full max-w-[400px]">
          {/* Mobile Brand Header */}
          <div className="lg:hidden flex flex-col items-center text-center mb-8">
            <Logo size="lg" />
            <p className="mt-2 text-xs text-neutral-400">
              Private tobacco &amp; daily habit tracker
            </p>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
            className={cn(UI.CARD, 'p-6 sm:p-7 w-full bg-bg-card')}
          >
            {mode !== 'RESET' ? (
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 p-1 mb-6 rounded-xl bg-bg-elevated border border-white/[0.08]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'LOGIN'}
                  onClick={() => { setMode('LOGIN'); setMsg({ t: '', c: '' }); }}
                  className={cn(
                    'min-h-10 h-10 rounded-lg text-xs font-semibold transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-accent',
                    mode === 'LOGIN' ? 'bg-accent text-black' : 'text-neutral-400 hover:text-white'
                  )}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'REGISTER'}
                  onClick={() => { setMode('REGISTER'); setMsg({ t: '', c: '' }); }}
                  className={cn(
                    'min-h-10 h-10 rounded-lg text-xs font-semibold transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-accent',
                    mode === 'REGISTER' ? 'bg-accent text-black' : 'text-neutral-400 hover:text-white'
                  )}
                >
                  Create account
                </button>
              </div>
            ) : (
              <div className="mb-6">
                <p className="text-lg font-bold tracking-tight text-white">Reset password</p>
                <p className="mt-1 text-xs text-neutral-400">
                  Enter your email and we&apos;ll send a reset link.
                </p>
              </div>
            )}

            <form
              className="flex flex-col gap-5"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!loading) handle();
              }}
            >
              {msg.c && (
                <div
                  role={msg.t === 'FAULT' ? 'alert' : 'status'}
                  aria-live={msg.t === 'FAULT' ? 'assertive' : 'polite'}
                  className={cn(
                    'px-3.5 py-2.5 rounded-lg text-xs font-medium border leading-relaxed',
                    msg.t === 'FAULT'
                      ? 'bg-red-500/12 text-rose-300 border-red-500/25'
                      : 'bg-accent/12 text-accent border-accent/25'
                  )}
                >
                  {msg.c}
                </div>
              )}

              <div className="flex flex-col gap-4 text-left">
                {mode === 'REGISTER' && (
                  <Input
                    label="Name"
                    value={n}
                    onChange={setN}
                    isDark
                    placeholder="Your name"
                    autoComplete="name"
                    name="name"
                    enterKeyHint="next"
                  />
                )}
                <Input
                  label="Email"
                  type="email"
                  value={e}
                  onChange={setE}
                  isDark
                  placeholder="you@example.com"
                  autoComplete="email"
                  name="email"
                  inputMode="email"
                  enterKeyHint={mode === 'RESET' ? 'send' : 'next'}
                />
                {mode !== 'RESET' && (
                  <div>
                    <div className="relative">
                      <Input
                        label="Password"
                        type={showPassword ? 'text' : 'password'}
                        value={p}
                        onChange={setP}
                        isDark
                        placeholder="••••••••••••"
                        autoComplete={mode === 'REGISTER' ? 'new-password' : 'current-password'}
                        name="password"
                        enterKeyHint="go"
                        className="[&_input]:pr-12"
                        aria-describedby={mode === 'REGISTER' ? 'password-hint' : undefined}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((value) => !value)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-0.5 bottom-0 min-w-11 min-h-11 flex items-center justify-center text-neutral-400 hover:text-white rounded-lg outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    {mode === 'REGISTER' && (
                      <p id="password-hint" className="mt-1.5 text-xs text-neutral-400">
                        Use at least 12 characters.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <button
                type="submit"
                aria-busy={loading}
                disabled={loading || !isOnline}
                className="flex items-center justify-center w-full min-h-11 h-11 rounded-[10px] bg-accent text-black font-semibold text-sm hover:brightness-110 active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none transition-all outline-hidden focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg-card"
              >
                {loading ? (
                  <Loader2 className="animate-spin" size={18} strokeWidth={2.5} />
                ) : mode === 'LOGIN' ? 'Sign in' : mode === 'REGISTER' ? 'Create account' : 'Send reset link'}
              </button>

              {mode !== 'RESET' && (
                <>
                  <div className="flex items-center gap-3">
                    <div className="flex-1 h-px bg-white/[0.08]" />
                    <span className="text-xs text-neutral-400">or</span>
                    <div className="flex-1 h-px bg-white/[0.08]" />
                  </div>
                  <button
                    type="button"
                    onClick={handleGoogle}
                    disabled={loading || !isOnline}
                    className="flex items-center justify-center w-full min-h-11 h-11 rounded-[10px] border border-white/[0.1] bg-white/[0.04] text-white font-semibold text-sm hover:bg-white/[0.08] active:scale-[0.98] transition-all disabled:opacity-40 outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    Continue with Google
                  </button>
                </>
              )}

              <div className="flex justify-center pt-1">
                {mode === 'LOGIN' && (
                  <button
                    type="button"
                    onClick={() => { setMode('RESET'); setMsg({ t: '', c: '' }); }}
                    className="inline-flex items-center justify-center min-h-11 px-3 rounded-lg text-xs font-medium text-neutral-400 hover:text-white transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    Forgot password?
                  </button>
                )}
                {mode === 'RESET' && (
                  <button
                    type="button"
                    onClick={() => { setMode('LOGIN'); setMsg({ t: '', c: '' }); }}
                    className="inline-flex items-center justify-center min-h-11 px-3 rounded-lg text-xs font-medium text-neutral-400 hover:text-white transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    Return to sign in
                  </button>
                )}
              </div>
            </form>
          </motion.div>
        </div>
      </div>
    </main>
  );
});
