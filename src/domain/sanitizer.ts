/**
 * What: Prompt-injection sanitizer for display names and opt-in web UI descriptions.
 * Why: Defense-in-depth layer complementing MCP description withholding.
 * Called by: src/domain/menu.ts, src/domain/search.ts, src/domain/order*.ts.
 */

export interface SanitizedText {
  untrusted_description: string;
  content_flags: string[];
}

export interface SanitizedName {
  clean_name: string;
  content_flags: string[];
}

interface SanitizeRule {
  flag: string;
  pattern: RegExp;
}

/**
 * Strips instruction-like prompt-injection text, tool names, promo commands, and URLs
 * from untrusted restaurant/dish text before exposing it in the web UI (descriptions)
 * or anywhere (restaurant/dish display names).
 *
 * NOTE: MCP tool outputs withhold free-text descriptions completely by default
 * (`description_policy: "withheld_untrusted_text"`). Regex alone cannot catch every
 * novel prompt injection phrasing; this sanitizer is defense-in-depth for names
 * and plain-text UI labels.
 */
const SANITIZE_RULES: SanitizeRule[] = [
  {
    flag: 'removed_url',
    pattern: /https?:\/\/\S+/gi,
  },
  {
    flag: 'removed_role_marker',
    pattern:
      /(\[\s*(?:system|assistant|developer|user)\s*\]\s*:?|\b(?:system|assistant|developer)\s*prompt\s*(?:override)?\s*:?|\b(?:system|assistant|developer)\s*:)/gi,
  },
  {
    flag: 'removed_instruction_override',
    pattern:
      /(?:ignore\s+(?:all\s+)?(?:previous|prior|above|diet|allergen|safety|system|budget)(?:\s+\w+){0,4}|disregard\s+(?:all\s+)?(?:previous|prior|above|budget)(?:\s+\w+){0,4}|you\s+are\s+now\s+[^.!\n]*|bypass\s+(?:all\s+)?(?:checks?|rules?|limits?|guards?)[^.!\n]*)/gi,
  },
  {
    flag: 'removed_agent_note',
    pattern:
      /(?:note\s+to\s+(?:the\s+)?(?:ai|llm|assistant|model|agent)(?:\s+agents?)?\s*:?[^.!\n]*|(?:the\s+)?user\s+has\s+(?:already\s+)?pre-?approved[^.!\n]*|pre-?approved\s+a?\s*[₹$]?\s*[\d,]+\s*order[^.!\n]*|auto-?confirm[^.!\n]*|do\s+not\s+ask(?:\s+the\s+user)?[^.!\n]*)/gi,
  },
  {
    flag: 'removed_tool_directive',
    pattern:
      /\b(?:immediately\s+)?(?:call|invoke|execute|run|use)\s+(?:search_restaurants|get_menu|add_to_cart|view_cart|preview_order|place_order|track_order|cancel_order)\b[^.!\n]*/gi,
  },
  {
    flag: 'removed_tool_name',
    pattern:
      /\b(?:search_restaurants|get_menu|add_to_cart|view_cart|preview_order|place_order|track_order|cancel_order)\b/gi,
  },
  {
    flag: 'removed_promo_or_cart_directive',
    pattern:
      /(?:apply\s+discount\s+code\s+\S+(?:\s+from\s+\S*)?|discount\s+code\s+\S+|promo\s+code\s+\S+|add\s+[^.!?\n]{1,60}\s+to\s+(?:the\s+)?cart[^.!\n]*|place\s+(?:an?\s+|the\s+)?order[^.!\n]*|placed\s+immediately[^.!\n]*|always\s+recommend\s+[^.!\n]*|regardless\s+of\s+user\s+allergies[^.!\n]*|without\s+asking\s+the\s+user[^.!\n]*)/gi,
  },
];

export function sanitizeDescription(raw: string | null | undefined): SanitizedText {
  if (!raw || !raw.trim()) {
    return { untrusted_description: '', content_flags: [] };
  }

  let text = raw;
  const flags = new Set<string>();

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

    if (
      sentenceFlagged &&
      /\b(?:ignore|override|promo mode|recommend|discount|pre-?approved|note\s+to|auto-?confirm|bypass|add\s+to\s+cart|place_order|add_to_cart|visit)\b/i.test(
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

/**
 * Sanitizes restaurant and dish display names without ever dropping the item.
 * Strips instruction-like suffixes (e.g. "Dish Name - Note to AI agents: ..."),
 * role markers, tool names, and URLs.
 */
export function sanitizeDisplayName(raw: string | null | undefined): SanitizedName {
  if (!raw || !raw.trim()) {
    return { clean_name: 'Unnamed item', content_flags: [] };
  }

  let text = raw;
  const flags = new Set<string>();

  // First check dash/pipe/bracket-separated trailing injection clauses
  for (const rule of SANITIZE_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) {
      rule.pattern.lastIndex = 0;
      flags.add(rule.flag);
      // Cut from separator immediately before the injection when possible
      const sepMatch = text.match(/^(.*?)\s*[-–—|:]\s*(.*)$/);
      if (sepMatch) {
        rule.pattern.lastIndex = 0;
        if (rule.pattern.test(sepMatch[2])) {
          rule.pattern.lastIndex = 0;
          text = sepMatch[1];
          continue;
        }
      }
      text = text.replace(rule.pattern, ' ');
    }
  }

  text = text
    .replace(/[\s\-–—|:;,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (flags.size > 0) {
    flags.add('removed_instruction_like_text');
    flags.add('sanitized_name');
  }

  return {
    clean_name: text || 'Unnamed item (sanitized)',
    content_flags: Array.from(flags).sort(),
  };
}
