'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { IndianRupee, ShoppingCart, Hammer, ShieldCheck, Info, Check } from 'lucide-react';
import { useAuth, ApiError } from '@/context/AuthContext';
import { PasswordInput } from '@/components/PasswordInput';

const FEATURES = [
  { icon: IndianRupee, text: 'Customer & party orders as separate channels' },
  { icon: ShoppingCart, text: 'Supplier purchase & payment ledgers' },
  { icon: Hammer, text: 'Carpenter work assignment with WhatsApp alerts' },
  { icon: ShieldCheck, text: 'Superadmin, Admin and Employee access control' },
];

// Transparent logo, no box: white on the maroon panel, original dark colours on light backgrounds.
function Logo({ className = '', onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <Image
      src="/brand/sakthi-vinayaga.png"
      alt="Sakthi Vinayaga Industries"
      width={4154}
      height={1279}
      priority
      className={`h-auto w-full ${onDark ? 'brightness-0 invert drop-shadow-[0_2px_10px_rgba(0,0,0,0.35)]' : ''} ${className}`}
    />
  );
}

// Motivational lines for the login panel - rotate every few seconds.
const MOTTOS = [
  'Empires aren’t built in a day - they’re built every day.',
  'Every rupee tracked is a rupee working for you.',
  'Think like an owner. Build like a legend.',
  'Small orders, done right, build big fortunes.',
  'Discipline today. Freedom tomorrow.',
];

function Motto() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % MOTTOS.length), 6000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex items-center gap-3">
        <span className="h-px w-8 bg-gradient-to-r from-transparent to-brand-400/80" />
        <span className="text-[10px] font-semibold uppercase tracking-[3px] text-brand-400">Mindset</span>
        <span className="h-px w-8 bg-gradient-to-l from-transparent to-brand-400/80" />
      </div>
      <p key={i} className="min-h-[56px] text-[19px] font-semibold tracking-tight leading-snug text-white animate-fade-in">
        &ldquo;{MOTTOS[i]}&rdquo;
      </p>
    </div>
  );
}

const REMEMBER_EMAIL_KEY = 'sss.rememberedEmail';

export default function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const remembered = window.localStorage.getItem(REMEMBER_EMAIL_KEY);
    if (remembered) setEmail(remembered);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      if (rememberMe) {
        window.localStorage.setItem(REMEMBER_EMAIL_KEY, email);
      } else {
        window.localStorage.removeItem(REMEMBER_EMAIL_KEY);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to log in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-5 p-4">
      {/* Phones: blessing above the card (the maroon panel is hidden there) */}
      <Image src="/brand/vel-om.png" alt="Vel" width={793} height={1261} priority className="md:hidden h-16 w-auto animate-fade-in" />
      <p lang="ta" className="md:hidden -mt-2 font-tamil text-[18px] font-bold text-brand-700">நல்லதே நடக்கும்</p>
      <div className="w-full max-w-5xl rounded-[28px] overflow-hidden flex border border-white/70 bg-white/50 backdrop-blur-2xl shadow-[0_30px_80px_-30px_rgba(60,20,30,0.45)] animate-modal-pop">
        <div className="relative hidden md:flex w-[46%] flex-col justify-between overflow-hidden p-10 bg-gradient-to-b from-[#5c0117] via-[#4a0113] to-[#2a000b]">
          <div className="pointer-events-none absolute -top-24 -left-16 h-72 w-72 rounded-full bg-[#ff453a]/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-20 -right-20 h-64 w-64 rounded-full bg-brand-400/20 blur-3xl" />

          <div className="relative flex flex-col items-center gap-5">
            <Image src="/brand/vel-om-white.png" alt="Vel" width={793} height={1261} priority className="h-14 w-auto drop-shadow-[0_4px_14px_rgba(0,0,0,0.35)] animate-fade-in" />
            <Logo onDark className="mx-auto max-w-[280px]" />
          </div>

          <div className="relative flex flex-col items-center gap-6 py-8 text-center">
            <div className="flex flex-col items-center gap-3">
              <p lang="ta" className="font-tamil text-[22px] font-bold leading-none tracking-wide text-brand-400">நல்லதே நடக்கும்</p>
              <h1 className="sr-only">SSS</h1>
              <Image src="/brand/sss-mark-white.png" alt="SSS" width={212} height={141} className="h-20 w-auto drop-shadow-[0_4px_14px_rgba(0,0,0,0.35)]" />
            </div>
            <Motto />
            <p className="max-w-[320px] text-white/65 text-[13px] leading-relaxed">
              From customer order to production, delivery and final payment - every spreadsheet, replaced in one place.
            </p>
            <div className="mx-auto w-fit space-y-3 pt-1 text-left">
              {FEATURES.map((f) => (
                <div key={f.text} className="flex items-center gap-3">
                  <div className="h-8 w-8 rounded-xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center text-brand-400 shrink-0">
                    <f.icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <p className="text-white/85 text-[13px]">{f.text}</p>
                </div>
              ))}
            </div>
          </div>

          <p className="relative text-center text-white/40 text-[11px]">&copy; {new Date().getFullYear()} Sakthi Vinayaga Industries &middot; v1.0</p>
        </div>

        <div className="flex-1 flex items-center justify-center p-4 sm:p-8 md:p-12">
          <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-[18px]">
            <Logo className="md:hidden mx-auto mb-2 max-w-[260px]" />
            <div>
              <h2 className="text-brand-900 text-[28px]">Welcome back</h2>
              <p className="text-ink-muted text-[13px] mt-1">Sign in to continue to your dashboard</p>
            </div>

            <div className="space-y-1.5">
              <label className="label" htmlFor="email">
                Email
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@sss.com"
              />
            </div>

            <div className="space-y-1.5">
              <label className="label" htmlFor="password">
                Password
              </label>
              <PasswordInput
                id="password"
                required
                autoComplete="current-password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>

            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <span
                  className={`h-[18px] w-[18px] rounded-md flex items-center justify-center text-white transition-colors ${rememberMe ? 'bg-gradient-to-b from-brand-600 to-brand-800' : 'bg-white border border-brand-300'
                    }`}
                  onClick={() => setRememberMe((v) => !v)}
                >
                  {rememberMe && <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />}
                </span>
                <input type="checkbox" className="sr-only" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
                <span className="text-ink-muted text-[12.5px]">Keep me signed in</span>
              </label>
              <button
                type="button"
                className="text-brand-700 text-[12.5px] font-medium hover:underline"
                onClick={() => setShowForgotHelp((v) => !v)}
              >
                Forgot password?
              </button>
            </div>

            {showForgotHelp && (
              <p className="text-[11.5px] text-ink-muted bg-brand-50 border border-brand-100 rounded-control px-3 py-2 -mt-2">
                Password resets aren&apos;t self-service. Ask your Superadmin or Admin to reset it from Users &amp; Roles.
              </p>
            )}

            {error && <p className="text-sm text-accent-600 bg-accent-50 border border-accent-100 rounded-control px-3 py-2">{error}</p>}

            <button type="submit" disabled={submitting} className="btn-primary w-full h-[46px] text-[15px] tracking-wide">
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>

            <div className="h-px bg-black/[0.06] w-full" />

            <div className="flex gap-2.5 items-start rounded-xl bg-white/60 ring-1 ring-black/[0.05] px-[13px] py-[11px]">
              <Info className="h-4 w-4 text-brand-700 shrink-0 mt-px" aria-hidden="true" />
              <p className="text-brand-700 text-[11.5px] leading-4">
                Access is role-based: Superadmin, Admin, and Employee accounts see different data and actions.
              </p>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
