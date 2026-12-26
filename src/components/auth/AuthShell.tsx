/**
 * What: Shared layout for log in and sign up: a short brand panel beside the form, and a password
 *       field with a show/hide control.
 * Why: Consistent, accessible auth screens. Authentication itself (routes, cookies, rules) is unchanged.
 * Called by: src/app/login/page.tsx, src/app/signup/page.tsx.
 */
'use client';
import { useState, type ReactNode } from 'react';
import { BrandMark } from '../brand/Brand';
import { Icon, type IconName } from '../ui/Icon';

export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const points: Array<[IconName, string]> = [
    ['leaf', 'Your diet and allergies are enforced on every order'],
    ['wallet', 'Budgets and caps you set are respected'],
    ['shield', 'Nothing is ordered without your confirmation'],
  ];
  return (
    <main id="main" className="mx-auto grid min-h-[calc(100dvh-3.5rem)] max-w-6xl items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_minmax(0,460px)]">
      <div className="hidden lg:block">
        <BrandMark size={48} />
        <h2 className="mt-6 font-display text-4xl font-extrabold leading-tight text-fg">Food that fits you,<br /><span className="text-brand-400">every single order.</span></h2>
        <ul className="mt-8 space-y-4">
          {points.map(([icon, text]) => (
            <li key={text} className="flex items-center gap-3 text-muted"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-500/10 text-brand-300 ring-1 ring-brand-400/20"><Icon name={icon} size={18} /></span>{text}</li>
          ))}
        </ul>
      </div>
      <div className="surface-raised w-full p-6 sm:p-8 animate-rise">
        <h1 className="font-display text-2xl font-bold text-fg">{title}</h1>
        <p className="mt-1 text-sm text-muted">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </div>
    </main>
  );
}

export function PasswordField({ value, onChange, label = 'Password', autoComplete, minLength, hint }: {
  value: string; onChange: (v: string) => void; label?: string; autoComplete: string; minLength?: number; hint?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <label className="block">
      <span className="label">{label}</span>
      <span className="relative block">
        <input type={show ? 'text' : 'password'} required minLength={minLength} value={value} autoComplete={autoComplete} aria-label={label}
          onChange={(e) => onChange(e.target.value)} className="field pr-11" />
        <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}
          className="absolute inset-y-0 right-1 my-auto flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:text-fg">
          <Icon name={show ? 'eye-off' : 'eye'} size={17} />
        </button>
      </span>
      {hint && <span className="mt-1 block text-[11px] text-subtle">{hint}</span>}
    </label>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return <p role="alert" className="flex items-start gap-2 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2.5 text-sm text-bad"><Icon name="alert" size={16} className="mt-0.5" />{message}</p>;
}
