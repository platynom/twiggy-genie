/**
 * What: One consistent 24px line-icon set (1.75 stroke), drawn here so no icon dependency is added.
 * Why: Replaces text buttons ("Mic", "TTS") and ad-hoc glyphs with a single visual language.
 * Called by: header, chat, cart, planner, profile, connect pages.
 */

const PATHS: Record<string, React.ReactNode> = {
  send: <path d="M5 12h12M13 6l6 6-6 6" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></>,
  'mic-off': <><path d="M4 4l16 16" /><path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 10V6a3 3 0 0 0-5.8-1.1M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11c0 .9-.2 1.8-.5 2.6M12 17.5V21" /></>,
  speaker: <><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></>,
  'speaker-off': <><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></>,
  cart: <><path d="M3 4h2l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L20.5 8H6.2" /><circle cx="9.5" cy="19.5" r="1.25" /><circle cx="17" cy="19.5" r="1.25" /></>,
  sparkle: <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />,
  check: <path d="M5 12.5l4.2 4.2L19 7" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.6a3.2 3.2 0 0 1 0 5.8M17.5 13.6A5.5 5.5 0 0 1 20.5 19" /></>,
  plug: <><path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5" /></>,
  user: <><circle cx="12" cy="8.5" r="3.7" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></>,
  chevron: <path d="M9 6l6 6-6 6" />,
  'chevron-down': <path d="M6 9l6 6 6-6" />,
  plan: <><rect x="4" y="4.5" width="16" height="15.5" rx="3" /><path d="M8 2.5v4M16 2.5v4M4 10h16M8.5 14h3M8.5 17h6" /></>,
  shield: <><path d="M12 3.2l7 2.8v5.4c0 4.3-2.9 7.8-7 9.4-4.1-1.6-7-5.1-7-9.4V6z" /><path d="M8.8 12.2l2.2 2.2 4.3-4.4" /></>,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" /></>,
  wallet: <><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11V8" /><rect x="4" y="8" width="16" height="11" rx="2.5" /><circle cx="16" cy="13.5" r="1.2" /></>,
  leaf: <path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14zM5 19l7-7" />,
  alert: <><path d="M12 3.5l9 16H3z" /><path d="M12 10v4.2M12 17.2v.3" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8v.3" /></>,
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 12.5h8L17 7" />,
  minus: <path d="M6 12h12" />,
  plus: <path d="M12 6v12M6 12h12" />,
  bike: <><circle cx="6" cy="16.5" r="3" /><circle cx="18" cy="16.5" r="3" /><path d="M6 16.5l4-7h5l3 7M10 9.5L8.5 6H6.5M14 6h2.5" /></>,
  chef: <><path d="M7 13.5V19h10v-5.5" /><path d="M7 13.5a3.5 3.5 0 0 1-.6-6.9 4.5 4.5 0 0 1 8.4-1.4 3.6 3.6 0 1 1 2.2 8.3z" /></>,
  home: <path d="M4 11l8-6.5 8 6.5V20h-5.5v-5h-5v5H4z" />,
  receipt: <><path d="M6 3.5h12v17l-2.5-1.6L13 20.5l-2.5-1.6L8 20.5l-2-1.3z" /><path d="M9 8h6M9 11.5h6M9 15h3.5" /></>,
  logout: <><path d="M14 4.5H6.5v15H14" /><path d="M10.5 12H20M16.5 8l3.5 4-3.5 4" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="M11 12l8.5-8.5M16.5 6.5l2 2M14.5 8.5l1.5 1.5" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></>,
  eye: <><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  'eye-off': <><path d="M4 4l16 16" /><path d="M9.9 6a9.7 9.7 0 0 1 2.1-.2c6 0 9.5 6.2 9.5 6.2a16 16 0 0 1-2.9 3.6M6.2 7.6A16.5 16.5 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.6 9.6 0 0 0 4.3-1" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className = '', strokeWidth = 1.75 }: { name: IconName; size?: number; className?: string; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" className={`flex-none ${className}`} aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
