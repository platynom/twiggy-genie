'use client';
/**
 * What: Diet selector (segmented radio group) and allergen chips for sign-up and profile.
 * Why: Chips cover the seven allergens the catalog records; the free-text field keeps the existing
 *      comma-separated behaviour for anything else (the server still validates and normalises it).
 * Called by: src/app/signup/page.tsx, src/app/profile/page.tsx.
 */
import { Icon } from '../ui/Icon';

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
const DIETS: Array<{ value: Diet; label: string; hint: string; dot: string }> = [
  { value: 'veg', label: 'Vegetarian', hint: 'No meat, fish or egg', dot: 'text-ok' },
  { value: 'jain', label: 'Jain', hint: 'Vegetarian, Jain-suitable', dot: 'text-ok' },
  { value: 'eggetarian', label: 'Eggetarian', hint: 'Vegetarian plus egg', dot: 'text-warn' },
  { value: 'nonveg', label: 'Non-veg', hint: 'Everything', dot: 'text-bad' },
];
export const CATALOG_ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'egg', 'soy', 'shellfish'];

export function DietPicker({ value, onChange }: { value: Diet; onChange: (d: Diet) => void }) {
  return (
    <fieldset>
      <legend className="label">Diet</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {DIETS.map((d) => (
          <label key={d.value} className={`cursor-pointer rounded-xl p-2.5 ring-1 transition ${value === d.value ? 'bg-brand-500/10 ring-brand-400/70' : 'bg-ink-950 ring-white/[0.09] hover:ring-white/25'}`}>
            <input type="radio" name="diet" value={d.value} checked={value === d.value} onChange={() => onChange(d.value)} className="sr-only" />
            <span className="flex items-center gap-1.5 text-sm font-semibold text-fg"><span className={`veg-dot ${d.dot}`} />{d.label}</span>
            <span className="mt-0.5 block text-[11px] text-subtle">{d.hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/s$/, '');

export function AllergenPicker({ text, onChange, label = 'Allergens' }: { text: string; onChange: (t: string) => void; label?: string }) {
  const items = text.split(',').map((s) => s.trim()).filter(Boolean);
  const has = (a: string) => items.some((x) => norm(x) === a);
  const toggle = (a: string) => onChange((has(a) ? items.filter((x) => norm(x) !== a) : [...items, a]).join(', '));
  return (
    <div>
      <span className="label">{label}</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common allergens">
        {CATALOG_ALLERGENS.map((a) => (
          <button key={a} type="button" aria-pressed={has(a)} onClick={() => toggle(a)}
            className={`chip chip-action h-8 px-3 text-[13px] ${has(a) ? 'border-bad/40 bg-bad/10 text-bad' : ''}`}>
            {has(a) && <Icon name="check" size={12} />}{a.replace('_', ' ')}
          </button>
        ))}
      </div>
      <input value={text} onChange={(e) => onChange(e.target.value)} placeholder="Or type them: peanut, tree_nuts, dairy" aria-label={`${label} (comma-separated)`} className="field mt-2" />
      <p className="mt-1 text-[11px] text-subtle">Menus record these seven allergens. Anything else you add is kept and treated as unverifiable, never as safe.</p>
    </div>
  );
}
