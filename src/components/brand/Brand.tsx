/**
 * What: Twiggy Genie brand mark (serving cloche with a genie sparkle), wordmark, assistant avatar
 *       and the shared "Genie is working" indicator. Original SVG, no external assets.
 * Why: One identity used by the header, chat, empty states and favicon (src/app/icon.svg).
 * Called by: SiteHeader, chat components, home page.
 */

export function BrandMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="tg-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffc44d" />
          <stop offset="1" stopColor="#ffa800" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill="url(#tg-bg)" />
      {/* cloche */}
      <path d="M9 27.5h22" stroke="#2a0614" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M11.5 26.5a8.5 8.5 0 0 1 17 0" fill="none" stroke="#2a0614" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="20" cy="16.4" r="1.6" fill="#2a0614" />
      {/* genie sparkle */}
      <path d="M29.5 8.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" fill="#FFF6EA" />
    </svg>
  );
}

export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`font-display text-[15px] font-extrabold tracking-tight text-fg ${className}`}>
      Twiggy<span className="text-brand-400"> Genie</span>
    </span>
  );
}

/** The assistant's avatar: the same cloche on a calm dark tile, so Genie reads as a concierge. */
export function GenieAvatar({ size = 32 }: { size?: number }) {
  return (
    <span
      className="genie-avatar inline-flex flex-none items-center justify-center rounded-xl bg-gradient-to-br from-ink-700 to-ink-800 ring-1 ring-white/10"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24">
        <path d="M3.5 17.5h17" stroke="#FFA347" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M5.5 16.5a6.5 6.5 0 0 1 13 0" fill="none" stroke="#FFA347" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="12" cy="8.6" r="1.2" fill="#FFA347" />
        <path d="M19 3.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" fill="#FFDCB0" />
      </svg>
    </span>
  );
}

/** Three-dot indicator for "a request is in flight". It never claims a specific step. */
export function WorkingDots({ label = 'Genie is working' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1" role="status" aria-label={label}>
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1.5 w-1.5 rounded-full bg-brand-300 animate-pulse-dot" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </span>
  );
}
