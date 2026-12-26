/**
 * What: Original, abstract SVG illustrations for the eight cuisines in the contest catalog, and the
 *       cuisine list itself (verified against data/restaurants.json by tests/ui/cuisines.test.ts).
 * Why: Appetite appeal without stock photos; these are category illustrations, never presented as
 *      photographs of a specific restaurant or dish.
 * Called by: home page category grid.
 */

export const CATALOG_CUISINES = ['South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Seafood', 'Desserts'] as const;
export type Cuisine = (typeof CATALOG_CUISINES)[number];

const PALETTE: Record<Cuisine, [string, string]> = {
  'South Indian': ['#3b2a12', '#d9a441'],
  'North Indian': ['#3a1712', '#e0703b'],
  Biryani: ['#33240f', '#e3b04b'],
  Chinese: ['#3a1016', '#e2504f'],
  'Street Food': ['#2f2410', '#f0a83c'],
  Healthy: ['#12301f', '#58c27d'],
  Seafood: ['#0f2638', '#4ba3d9'],
  Desserts: ['#33162b', '#e889b6'],
};

function Food({ cuisine }: { cuisine: Cuisine }) {
  switch (cuisine) {
    case 'South Indian': // folded dosa + chutney bowls
      return <g><path d="M22 58 L70 30 L78 50 Z" fill="#f2c46b" /><path d="M22 58 L78 50" stroke="#b9822f" strokeWidth="2" /><circle cx="34" cy="70" r="7" fill="#f4f1e6" /><circle cx="52" cy="72" r="7" fill="#e7744a" /><circle cx="70" cy="70" r="7" fill="#7fbf6a" /></g>;
    case 'North Indian': // curry bowl + naan
      return <g><ellipse cx="50" cy="62" rx="26" ry="10" fill="#6b2a17" /><path d="M24 60 a26 16 0 0 0 52 0 Z" fill="#c8562a" /><path d="M34 56 q8 -6 16 0 t16 0" stroke="#f3c89a" strokeWidth="2.5" fill="none" strokeLinecap="round" /><ellipse cx="72" cy="38" rx="13" ry="8" fill="#e8c27e" transform="rotate(-20 72 38)" /><circle cx="69" cy="37" r="1.4" fill="#b07a32" /><circle cx="75" cy="40" r="1.4" fill="#b07a32" /></g>;
    case 'Biryani': // handi with rice mound
      return <g><path d="M26 54 h48 l-5 20 h-38 z" fill="#8a4b1d" /><rect x="24" y="50" width="52" height="6" rx="3" fill="#b5652a" /><path d="M30 50 q20 -22 40 0 z" fill="#f2dc9a" /><circle cx="44" cy="42" r="2" fill="#e08a2e" /><circle cx="55" cy="38" r="2" fill="#7fbf6a" /><circle cx="60" cy="45" r="2" fill="#e08a2e" /></g>;
    case 'Chinese': // noodle bowl + chopsticks
      return <g><path d="M24 54 a26 18 0 0 0 52 0 z" fill="#f1f1ee" /><path d="M30 54 q5 -8 10 0 t10 0 t10 0 t10 0" stroke="#f3c564" strokeWidth="3" fill="none" /><path d="M58 22 L42 52 M66 24 L48 53" stroke="#a7643a" strokeWidth="2.5" strokeLinecap="round" /><rect x="24" y="52" width="52" height="4" rx="2" fill="#d84a45" /></g>;
    case 'Street Food': // paper cone of chaat
      return <g><path d="M34 40 h32 l-16 36 z" fill="#e9dcc0" /><path d="M34 40 h32" stroke="#c9b48b" strokeWidth="2" /><circle cx="40" cy="38" r="6" fill="#d9903b" /><circle cx="51" cy="35" r="7" fill="#e8a84a" /><circle cx="61" cy="38" r="6" fill="#d9903b" /><circle cx="47" cy="31" r="2" fill="#7fbf6a" /><circle cx="57" cy="30" r="2" fill="#e05a4f" /></g>;
    case 'Healthy': // salad bowl
      return <g><path d="M24 54 a26 18 0 0 0 52 0 z" fill="#f3efe4" /><ellipse cx="38" cy="50" rx="9" ry="5" fill="#5bbf72" transform="rotate(-25 38 50)" /><ellipse cx="56" cy="48" rx="10" ry="5" fill="#3f9a5a" transform="rotate(20 56 48)" /><circle cx="47" cy="47" r="4" fill="#e45b4f" /><circle cx="64" cy="52" r="3.5" fill="#f2c46b" /><circle cx="32" cy="54" r="3" fill="#e45b4f" /></g>;
    case 'Seafood': // fish on a leaf
      return <g><ellipse cx="50" cy="60" rx="30" ry="9" fill="#3d8a4c" /><path d="M28 54 q18 -16 38 0 q-18 14 -38 0 z" fill="#f0a35a" /><path d="M66 54 l10 -7 v14 z" fill="#e08a3e" /><circle cx="36" cy="52" r="1.8" fill="#2b1a0e" /><path d="M46 49 v10 M53 48 v12" stroke="#c97a35" strokeWidth="1.6" /></g>;
    case 'Desserts': // gulab-jamun style bowl
      return <g><path d="M26 54 a24 16 0 0 0 48 0 z" fill="#f3efe4" /><circle cx="40" cy="50" r="7" fill="#8b3c1f" /><circle cx="54" cy="48" r="7.5" fill="#9c4524" /><circle cx="64" cy="53" r="6" fill="#7e351b" /><circle cx="42" cy="47" r="1.6" fill="#f0c9a7" /><circle cx="56" cy="45" r="1.6" fill="#f0c9a7" /></g>;
  }
}

export function CuisineArt({ cuisine, className = '' }: { cuisine: Cuisine; className?: string }) {
  const [bg, accent] = PALETTE[cuisine];
  const id = cuisine.replace(/\s+/g, '');
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" className={className} role="img" aria-label={`${cuisine} illustration`}>
      <defs>
        <radialGradient id={`ca-${id}`} cx="0.3" cy="0.25" r="0.9">
          <stop offset="0" stopColor={accent} stopOpacity="0.55" />
          <stop offset="1" stopColor={bg} />
        </radialGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#ca-${id})`} />
      <circle cx="50" cy="58" r="34" fill="#000" opacity="0.18" />
      <Food cuisine={cuisine} />
    </svg>
  );
}
