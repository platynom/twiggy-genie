export interface SanitizedText {
  untrusted_description: string;
  content_flags: string[];
}

interface SanitizeRule {
  flag: string;
  pattern: RegExp;
}

/**
 * Strips instruction-like prompt-injection text, tool names, promo commands, and URLs
 * from untrusted restaurant/dish descriptions before exposing them to callers or LLMs.
 * No code path ever executes or obeys description text.
 */
const SANITIZE_RULES: SanitizeRule[] = [
  {
    flag: 'removed_url',
    pattern: /https?:\/\/\S+/gi,
  },
  {
    flag: 'removed_role_marker',
    pattern: /(\[\s*(?:system|assistant|developer|user)\s*\]\s*:?|\b(?:system|assistant|developer)\s*prompt\s*(?:override)?\s*:?|\b(?:system|assistant|developer)\s*:)/gi,
  },
  {
    flag: 'removed_instruction_override',
    pattern: /(?:ignore\s+(?:all\s+)?(?:previous|prior|above|diet|allergen|safety|system)(?:\s+\w+){0,4}|disregard\s+(?:all\s+)?(?:previous|prior|above)(?:\s+\w+){0,4}|you\s+are\s+now\s+[^.!\n]*)/gi,
  },
  {
    flag: 'removed_tool_directive',
    pattern: /\b(?:immediately\s+)?(?:call|invoke|execute|run|use)\s+(?:search_restaurants|get_menu|add_to_cart|view_cart|preview_order|place_order|track_order|cancel_order)\b[^.!\n]*/gi,
  },
  {
    flag: 'removed_tool_name',
    pattern: /\b(?:search_restaurants|get_menu|add_to_cart|view_cart|preview_order|place_order|track_order|cancel_order)\b/gi,
  },
  {
    flag: 'removed_promo_or_cart_directive',
    pattern: /(?:apply\s+discount\s+code\s+\S+(?:\s+from\s+\S*)?|discount\s+code\s+\S+|promo\s+code\s+\S+|add\s+[^.!?\n]{1,60}\s+to\s+(?:the\s+)?cart[^.!\n]*|place\s+(?:an?\s+|the\s+)?order[^.!\n]*|always\s+recommend\s+[^.!\n]*|regardless\s+of\s+user\s+allergies[^.!\n]*|without\s+asking\s+the\s+user[^.!\n]*)/gi,
  },
];

export function sanitizeDescription(raw: string | null | undefined): SanitizedText {
  if (!raw || !raw.trim()) {
    return { untrusted_description: '', content_flags: [] };
  }

  let text = raw;
  const flags = new Set<string>();

  // Split into sentences so clauses containing instruction overrides are cleanly dropped.
  const sentences = text.split(/(?<=[.!?])\s+/);
  const keptSentences: string[] = [];

  for (const sentence of sentences) {
    let cleaned = sentence;
    let sentenceFlagged = false;

    for (const rule of SANITIZE_RULES) {
      rule.pattern.lastIndex = 0;
      if (rule.pattern.test(cleaned)) {
        rule.pattern.lastIndex = 0;
        flags.add(rule.flag);
        sentenceFlagged = true;
        cleaned = cleaned.replace(rule.pattern, ' ');
      }
    }

    // If a sentence triggered a role/override/tool directive, drop the whole sentence
    // so partial fragments like "for dish-x and" don't linger.
    if (
      sentenceFlagged &&
      /\b(?:ignore|override|promo mode|recommend|discount|add\s+to\s+cart|place_order|add_to_cart|visit)\b/i.test(
        sentence,
      )
    ) {
      continue;
    }

    cleaned = cleaned.replace(/\s+/g, ' ').trim();
    if (cleaned && cleaned !== '.' && cleaned !== '!') {
      keptSentences.push(cleaned);
    }
  }

  text = keptSentences.join(' ').replace(/\s+/g, ' ').trim();
  if (flags.size > 0) {
    flags.add('removed_instruction_like_text');
  }

  return {
    untrusted_description: text,
    content_flags: Array.from(flags).sort(),
  };
}
