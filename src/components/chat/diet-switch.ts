/**
 * What: Reads a chat message for a wish to change the saved diet, and tells a clear command ("change me
 *       from Jain to non-veg") from a wish that needs a question first ("I want to order non-veg").
 * Why: The saved diet is a safety rule, so only the user's own clear words or a yes may change it. Plain
 *      rules decide that, not the model. Group plans, cart edits ("change it to veg") and negations are left alone.
 * Called by: src/app/chat/page.tsx.
 */
import { toRoman } from '@/agent/hindi';

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export const DIET_NAME: Record<Diet, string> = { veg: 'Veg', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-veg' };
export interface DietWish { kind: 'change' | 'ask'; target: Diet }

const TOKEN: Record<string, Diet> = { DNONVEG: 'nonveg', DEGG: 'eggetarian', DJAIN: 'jain', DVEG: 'veg' };
const T = '(?:DNONVEG|DEGG|DJAIN|DVEG)';

function mark(message: string): string {
  return toRoman(message.replace(/नॉन[\s-]*वेज|मांसाहारी/g, ' non-veg ').replace(/शाकाहारी|वेज/g, ' veg ').replace(/जैन/g, ' jain ')).toLowerCase().replace(/[’`]/g, "'")
    .replace(/\bnon[\s-]*(?:veg(?:etarian|gie)?|vej)\b|\bmansahari\b/g, ' DNONVEG ')
    .replace(/\begg?[ei]tarian\b/g, ' DEGG ')
    // Speech recognition often writes "Jain" as "Jane".
    .replace(/\bjain(?:i|ism)?\b|\bjane\b/g, ' DJAIN ')
    .replace(/\b(?:pure\s+)?veg(?:etarian|gie)?\b|\bshakahari\b/g, ' DVEG ')
    .replace(/\s+/g, ' ').trim();
}

const GROUP = /\b(?:plan|people|persons?|friends?|guests?|group|party|log|logon|diners?|for (?:two|three|four|five|six|\d+))\b/;
const PREF = /\b(?:diet|dietary|preferences?|profile|settings?)\b/;
const VERB = /\b(?:change|changed|switch|update|set|make|turn|convert|move|shift|badal\w*|badlo|kar ?do|karo)\b/;
const PLAIN = new Set(`change switch update convert move shift to from please pls now can could you i want would like d me my myself mujhe mera meri mere main and then show give items item food dishes dish options genie hey hi the a so ok okay kar do karo badal se mein ko back dna let's lets just`.split(' '));

export function dietWish(message: string, current: Diet): DietWish | null {
  const text = mark(message);
  if (/\b(?:don'?t|do not|never|mat)\b.{0,12}\b(?:change|switch|update|badal)/.test(text)) return null;
  const said = text.replace(new RegExp(`\\b(?:don'?t (?:want|eat|like)|do not (?:want|eat|like)|not|no|without|avoid|nahi|except)\\s+(?:any\\s+|a\\s+)?${T}\\b`, 'g'), ' ')
    .replace(new RegExp(`${T}\\s+(?:nahi|mat)\\b`, 'g'), ' ');
  const tokens = [...said.matchAll(new RegExp(T, 'g'))];
  if (!tokens.length || GROUP.test(said) || /^(?:is|are|was|does|did|why|what is|what's)\b/.test(said)) return null;

  const fromTo = said.match(new RegExp(`${T}\\s+(?:to(?:\\s+being)?(?:\\s+an?)?|se)\\s+(${T})`));
  const to = said.match(new RegExp(`\\bto\\s+(?:being\\s+|be\\s+|an?\\s+)*(${T})`));
  const target = TOKEN[fromTo?.[1] ?? to?.[1] ?? tokens[tokens.length - 1][0]];
  if (VERB.test(said) || (fromTo && /\bchange\b|\bswitch\b/.test(said))) {
    const plain = said.replace(new RegExp(T, 'g'), ' ').split(/[^a-z']+/).filter(Boolean).every((w) => PLAIN.has(w));
    if (PREF.test(said) || fromTo || plain) return { kind: 'change', target };
  }
  if (target === current) return null;
  const about = /^(?:(?:now|so|actually|btw|hey|genie|ab)[\s,]+)*(?:i am|i'm|im|i have become|i've become|i became|main)\b/.test(said) && said.split(' ').length <= 8;
  if (about) return { kind: 'ask', target };
  const wider = target === 'nonveg' || (target === 'eggetarian' && current !== 'nonveg');
  return wider ? { kind: 'ask', target } : null;
}

const MEAT = /\b(?:chicken|murg\w*|mutton|lamb|keema|fish|machh?li|prawns?|jhinga|crab|seafood|rogan josh)\b/;
const EGG = /\b(?:eggs?|anda|ande|omelette)\b/;

/** The diet a named dish would need, when the saved diet blocks it ("butter chicken" for a vegetarian). */
export function dietForDish(message: string, current: Diet): Diet | null {
  const text = toRoman(message).toLowerCase();
  if (current === 'nonveg' || GROUP.test(text) || /\b(?:no|not|without|avoid|allerg\w*|free|don'?t|nahi|bina)\b/.test(text)) return null;
  if (MEAT.test(text)) return 'nonveg';
  return EGG.test(text) && current !== 'eggetarian' ? 'eggetarian' : null;
}

/** True when the message asks for something in particular, so it is worth asking again after a switch. */
export const isSpecific = (message: string): boolean => /\d/.test(message) || MEAT.test(toRoman(message).toLowerCase()) || EGG.test(toRoman(message).toLowerCase());

/** A short answer to "switch your diet?". Anything else is a new message, and the diet stays as it is. */
export function dietAnswer(message: string): 'yes' | 'no' | null {
  const text = toRoman(message).toLowerCase().replace(/[^a-z' ]+/g, ' ').trim();
  if (text.split(/\s+/).length > 6) return null;
  if (/^(?:no|nope|nah|nahi|nahin|don'?t|do not|keep|stay|rehne|cancel|not)\b/.test(text)) return 'no';
  return /^(?:yes|yeah|yep|yup|ok|okay|sure|haan|han|ha|ji|switch|change|please|go ahead|do it|kar do|theek)\b/.test(text) && !/\b(?:no|not|don'?t|wait|nahi|ruko)\b/.test(text) ? 'yes' : null;
}
