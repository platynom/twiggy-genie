/**
 * What: The home page's thali: one steel plate, eight bowls, one bowl per cuisine in the contest
 *       catalog. Each bowl is a link that starts that cuisine's request. Original SVG, seen from above.
 * Why: The product's first screen should be food you can tap, not a list of features. These are
 *      category illustrations, never presented as photographs of a restaurant's dish.
 * Called by: src/app/page.tsx (links on); AuthShell and WelcomeState (decoration only).
 */
import { IntentLink } from './IntentLink';
import { CATALOG_CUISINES, type Cuisine } from './cuisines';

/** Fixed pseudo-random numbers, so the server and the browser draw the same grains. */
function seeded(seed: number) {
  let s = seed;
  return (min = 0, max = 1) => { s = (s * 16807) % 2147483647; return min + (s / 2147483647) * (max - min); };
}
const n = (v: number) => Math.round(v * 10) / 10;
/** `count` points spread evenly over a disc of radius `r` centred on the 100×100 bowl. */
function scatter(seed: number, count: number, r: number) {
  const rnd = seeded(seed);
  return Array.from({ length: count }, (_, i) => {
    const d = r * Math.sqrt((i + 0.5) / count); const a = i * 2.39996 + rnd(-0.3, 0.3);
    return { x: n(50 + d * Math.cos(a)), y: n(50 + d * Math.sin(a)), t: Math.round(rnd(0, 360)), k: rnd() };
  });
}

const CORIANDER = '#3f8f3a';
function Leaves({ seed, count = 7, r = 26, fill = CORIANDER }: { seed: number; count?: number; r?: number; fill?: string }) {
  return <>{scatter(seed, count, r).map((p, i) => (
    <path key={i} transform={`translate(${p.x} ${p.y}) rotate(${p.t})`} d="M0-4.4C2.4-3 2.6-.6 1.2.8 3.4.4 4 2.6 2.4 4 .8 4.8-.8 4.8-2.4 4-4 2.6-3.4.4-1.2.8-2.6-.6-2.4-3 0-4.4z" fill={fill} />
  ))}</>;
}

const GRAVY: Record<Cuisine, string> = {
  'South Indian': '#d9701c', 'North Indian': '#d2451b', Biryani: '#e9a52c', Chinese: '#8c3413',
  'Street Food': '#5d8c2a', Healthy: '#dfe8b4', Seafood: '#e08a2a', Desserts: '#b4561c',
};

function Dish({ cuisine }: { cuisine: Cuisine }) {
  switch (cuisine) {
    case 'South Indian': // idlis in sambar
      return <g>
        {scatter(11, 16, 33).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={1 + p.k * 1.6} fill="#f39a3c" opacity=".8" />)}
        {[[37, 41], [63, 44], [47, 65]].map(([x, y]) => <g key={x}>
          <circle cx={x + 1} cy={y + 2} r="14.5" fill="#8a3a0a" opacity=".45" />
          <circle cx={x} cy={y} r="14" fill="#fffaf0" /><circle cx={x} cy={y} r="10" fill="none" stroke="#e9dfca" strokeWidth="1.4" />
          <path d={`M${x - 8} ${y - 6}a10 10 0 0 1 8-4`} stroke="#fff" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        </g>)}
        <path d="M70 62l5 9M68 71l9-4M29 60l-5 7" stroke="#c22a16" strokeWidth="2.6" strokeLinecap="round" />
        <Leaves seed={5} count={5} r={31} />
      </g>;
    case 'North Indian': // paneer in makhani gravy, cream swirl
      return <g>
        <path d="M26 44c6-20 40-24 48-4s-10 34-26 32-22-18-10-24 24 4 16 13" fill="none" stroke="#ffe9cf" strokeWidth="3.2" strokeLinecap="round" />
        {[[34, 60, 12], [59, 34, 50], [66, 60, 28], [43, 37, 70], [50, 72, 8]].map(([x, y, t]) => <g key={x} transform={`translate(${x} ${y}) rotate(${t})`}>
          <rect x="-7" y="-5.5" width="15" height="14" rx="3" fill="#7d1d08" opacity=".5" /><rect x="-7.5" y="-7.5" width="15" height="14" rx="3" fill="#ffeccb" />
          <path d="M-4.5-3.5h7M-4.5.5h4" stroke="#e79b4b" strokeWidth="1.6" strokeLinecap="round" />
        </g>)}
        <Leaves seed={9} count={6} r={28} />
      </g>;
    case 'Biryani': { // long grains, fried onion, mint
      const tones = ['#fff3cf', '#ffe3a0', '#ffd06a', '#f7a531', '#fff8e4'];
      return <g>
        {scatter(23, 150, 37).map((p, i) => <rect key={i} x="-4.2" y="-1.1" width="8.4" height="2.2" rx="1.1" fill={tones[Math.floor(p.k * 5)]} transform={`translate(${p.x} ${p.y}) rotate(${p.t})`} />)}
        {scatter(31, 9, 27).map((p, i) => <path key={i} d="M-5 1q3-5 6-1t4-2" fill="none" stroke="#7a2f0d" strokeWidth="2" strokeLinecap="round" transform={`translate(${p.x} ${p.y}) rotate(${p.t})`} />)}
        <Leaves seed={41} count={6} r={24} fill="#2f7d3b" />
      </g>;
    }
    case 'Chinese': // noodles with peppers
      return <g fill="none" strokeLinecap="round">
        {scatter(17, 34, 27).map((p, i) => <path key={i} d="M-13 3C-8-9 0-8 2 0S11 9 14-3" stroke={['#ffd27a', '#f5b44a', '#ffe0a0'][i % 3]} strokeWidth="2.7" transform={`translate(${p.x} ${p.y}) rotate(${p.t})`} />)}
        {scatter(29, 12, 29).map((p, i) => <path key={i} d="M-5 0q5-4 10 0" stroke={['#d8261c', '#3f8f3a', '#f3f0dc'][i % 3]} strokeWidth="3.2" transform={`translate(${p.x} ${p.y}) rotate(${p.t})`} />)}
      </g>;
    case 'Street Food': // pani puri
      return <g>
        {[[50, 30], [31, 43], [69, 43], [38, 65], [62, 65], [50, 49]].map(([x, y], i) => <g key={i}>
          <circle cx={x + 1} cy={y + 2.5} r="11.5" fill="#23400c" opacity=".5" /><circle cx={x} cy={y} r="11" fill="#e79a36" />
          <circle cx={x - 2.5} cy={y - 3} r="6.5" fill="#f8c266" /><circle cx={x + 1} cy={y} r="5" fill="#7a3a0c" /><circle cx={x + 1} cy={y} r="4" fill="#6f9d2c" />
          <circle cx={x + 2.2} cy={y - 1} r="1.3" fill="#c22a16" /><circle cx={x - .8} cy={y + 1} r="1.1" fill="#ffe3a0" />
        </g>)}
      </g>;
    case 'Healthy': // salad
      return <g>
        {scatter(37, 15, 31).map((p, i) => <path key={i} d="M0-12C8-7 8 6 0 12-8 6-8-7 0-12z" fill={['#4c9b3a', '#7fbf4b', '#2f7d3b'][i % 3]} transform={`translate(${p.x} ${p.y}) rotate(${p.t})`} />)}
        {[[36, 38], [64, 56], [42, 66]].map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="9" fill="#2f7d3b" /><circle cx={x} cy={y} r="7.6" fill="#dff0b4" /><path d={`M${x - 3.5} ${y}h7M${x} ${y - 3.5}v7`} stroke="#a9cf77" strokeWidth="1.8" strokeLinecap="round" /></g>)}
        {[[60, 35], [54, 52], [30, 55]].map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="6.5" fill="#d8261c" /><circle cx={x - 2} cy={y - 2} r="1.8" fill="#ff9c86" /></g>)}
      </g>;
    case 'Seafood': // prawns in coconut curry
      return <g>
        <path d="M24 50c10-14 40-16 52 0" fill="none" stroke="#ffd79a" strokeWidth="2.4" strokeLinecap="round" opacity=".8" />
        {[[37, 38, 0], [63, 46, 110], [43, 66, 230]].map(([x, y, t]) => <g key={x} transform={`translate(${x} ${y}) rotate(${t})`} fill="none" strokeLinecap="round">
          <path d="M-11 5A12 12 0 1 1 8 9" stroke="#7d2a0a" strokeWidth="9" opacity=".4" transform="translate(1 2)" />
          <path d="M-11 5A12 12 0 1 1 8 9" stroke="#ff7f50" strokeWidth="8.4" /><path d="M-11 4A11 11 0 1 1 7 8" stroke="#ffc9ae" strokeWidth="2.2" strokeDasharray="1 5" />
          <path d="M8 9l5 5M8 9l7 0" stroke="#d8451c" strokeWidth="3" />
        </g>)}
        <Leaves seed={13} count={6} r={30} />
      </g>;
    case 'Desserts': // gulab jamun
      return <g>
        {[[38, 40], [62, 40], [50, 62]].map(([x, y]) => <g key={`${x}${y}`}>
          <circle cx={x + 1} cy={y + 3} r="14" fill="#4c1a05" opacity=".55" /><circle cx={x} cy={y} r="13.5" fill="#7a2a0c" /><circle cx={x - 2} cy={y - 2.5} r="9.5" fill="#9c3d14" />
          <path d={`M${x - 8} ${y - 5}a9 9 0 0 1 7-5`} stroke="#ffcf9c" strokeWidth="2.6" strokeLinecap="round" fill="none" />
        </g>)}
        {scatter(19, 16, 27).map((p, i) => <rect key={i} x="-2" y="-.9" width="4" height="1.8" rx=".9" fill={i % 3 ? '#9cc24a' : '#fff3d6'} transform={`translate(${p.x} ${p.y}) rotate(${p.t})`} />)}
      </g>;
  }
}

export function Bowl({ cuisine, className = '' }: { cuisine: Cuisine; className?: string }) {
  const id = `bw-${cuisine.replace(/\s+/g, '')}`;
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <defs><clipPath id={id}><circle cx="50" cy="50" r="40" /></clipPath></defs>
      <circle cx="50" cy="50" r="49" fill="#b9a7a4" /><circle cx="50" cy="50" r="47.6" fill="#f4eeec" /><circle cx="50" cy="50" r="43" fill="#8f7a78" />
      <g clipPath={`url(#${id})`}>
        <circle cx="50" cy="50" r="40" fill={GRAVY[cuisine]} />
        <Dish cuisine={cuisine} />
        <circle cx="50" cy="55" r="44" fill="none" stroke="#2a0614" strokeWidth="8" opacity=".22" />
      </g>
      <path d="M12 36A41 41 0 0 1 36 12" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function Plate() {
  const spots = scatter(53, 26, 38);
  return (
    <svg viewBox="0 0 600 600" className="absolute inset-0 h-full w-full" aria-hidden="true">
      <circle cx="300" cy="300" r="298" fill="#a89492" /><circle cx="300" cy="300" r="292" fill="#fbf7f5" /><circle cx="300" cy="300" r="278" fill="#cfc0bd" />
      <circle cx="300" cy="300" r="273" fill="#e6dbd8" />
      <path d="M62 236A247 247 0 0 1 236 62" stroke="#fff" strokeWidth="9" strokeLinecap="round" fill="none" />
      <path d="M538 364A247 247 0 0 1 364 538" stroke="#fff" strokeWidth="5" strokeLinecap="round" fill="none" opacity=".8" />
      <circle cx="303" cy="306" r="99" fill="#8f7a78" opacity=".55" />
      <g transform="translate(198 198) scale(2.04)">
        <circle cx="50" cy="50" r="48.5" fill="#eec078" />
        <circle cx="49.4" cy="49.2" r="45" fill="#f7d596" />
        {spots.map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx={n(1.6 + p.k * 3.4)} ry={n(1.2 + p.k * 2)} transform={`rotate(${p.t} ${p.x} ${p.y})`} fill={i % 3 ? '#cf8a3a' : '#9a5320'} opacity=".75" />)}
      </g>
    </svg>
  );
}

/** Bowl centres on a ring, as percentages of the plate. */
const RING = CATALOG_CUISINES.map((cuisine, i) => {
  const a = (i / CATALOG_CUISINES.length) * Math.PI * 2 - Math.PI / 2 + Math.PI / 8;
  return { cuisine, left: `${n(50 + 34.6 * Math.cos(a))}%`, top: `${n(50 + 34.6 * Math.sin(a))}%`, delay: `${120 + i * 55}ms` };
});

export function Thali({ signedIn = false, interactive = false, className = '' }: { signedIn?: boolean; interactive?: boolean; className?: string }) {
  const bowls = RING.map(({ cuisine, left, top, delay }) => {
    const art = <Bowl cuisine={cuisine} className="block h-full w-full" />;
    return (
      <li key={cuisine} className="thali-bowl" style={{ left, top, animationDelay: delay }}>
        {interactive
          ? <IntentLink intent={{ kind: 'cuisine', cuisine }} signedIn={signedIn} className="thali-link">{art}<span className="thali-label">{cuisine}</span></IntentLink>
          : art}
      </li>
    );
  });
  return (
    <div className={`thali ${interactive ? 'thali-lit' : ''} ${className}`} aria-hidden={interactive ? undefined : true}>
      <Plate />
      <ul aria-label={interactive ? 'Pick a cuisine' : undefined}>{bowls}</ul>
    </div>
  );
}
