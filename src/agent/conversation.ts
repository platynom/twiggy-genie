/**
 * What: Recognises turns that are conversation (questions, "give me a list", "thanks") rather than
 *       an order, and keeps the live model's answers to them grounded in tool results.
 * Why: After any reply that ended in a question, the loop treated the next message as the answer to
 *      an order clarification and replaced a model reply containing "?" with one fixed sentence. A
 *      real user asking "tell me the pricing of each item" never saw Gemini's answer (27 Dec).
 * Called by: src/agent/loop.ts, tests/agent/conversation.test.ts.
 */
import { asciiDigits, say, toRoman, type ReplyLanguage } from './hindi';
import { foodWords, hasFoodWord, requestedTargetTokens } from './request-guards';
import type { AgentMessage } from './types';

type Observation = { tool: string; isError: boolean; data: unknown };
interface Dish { id?: string; name?: string; price_inr?: number; eta_minutes?: number; allowed_for_you?: boolean; is_available?: boolean }
interface Venue { name?: string; is_open?: boolean; sample_dishes?: Dish[] }
export interface Option { dish: string; venue: string; price: number; eta?: number }

const SMALL_TALK_HINDI = /^(?:aur |arre |hello |hi |hey )?(?:bhai |yaar )?(?:namaste|kya haal(?: hai)?|kaise ho|kaisi ho|shukriya|dhanyavaad|dhanyawad|thanks|theek hai bhai)\b[^?]{0,20}\??[^\p{L}]*$/iu;
const LEAD = /^(?:(?:okay|ok|hi|hello|hey|so|and|but|no|yes|yeah|well|alright|genie|please|pls|can you|could you|will you|just)\b[\s,.!]*)*/i;
const ASKS = /^(?:what|whats|which|how|who|why|when|where|do you|does|did|is|are|was|have you|any(?:thing)? (?:else|other|more|good)|tell me|explain|describe|compare|list|suggest|recommend)\b/i;
const WANTS_INFORMATION = /\b(?:pric(?:e|es|ing)|costs?|how much|menus?|list(?: of)?|(?:my|the|what|more|other|all|some|your) (?:options|choices)|details?|what (?:do|did|can|all|else) (?:we|you|i)|do you have|is there|are there|available|difference between)\b/i;
const ACTS = /\b(?:order|add|buy|book|get me|i(?:['’]ll| will)? (?:want|take|need)|i(?:['’]ll| will) have|place|checkout|preview|remove|swap|replace|change|cancel|clear|confirm|make it|repeat|usual)\b/i;
const SMALL_TALK = /^(?:thanks?|thank you|thx|cool|nice|great|awesome|lol|haha|bye|good (?:morning|afternoon|evening|night)|hi|hello|hey|namaste|how are you|can you hear me|are you there|i(?:['’]m| am) (?:bored|back|tired))\b(?:[\s,!.?]+(?:so much|a lot|there|genie|you|doing|today|again|very much|that helps|bro|yaar))*[\s!.?]*$/i;

// Hindi/Hinglish questions can carry the question word anywhere ("dosa kitne ka hai", "milega kya").
const ASKS_HINDI = /\b(?:kya|kitn[aei]|kaun(?:sa|si|se)?|konsa|kab|kahan|kaha|kaise|kyun|kyu|batao|bata|btao|btana|batana|batana|suggest|dikhao|rate|daam|sawaal|milega|milegi|haal)\b/i;
const ACTS_HINDI = /\b(?:daal(?:o|na|do)?|dal(?:o|do|na)?|daldo|add|jod(?:o|na)?|mangwa(?:o|na)?|hata(?:o|na|do)?|kar ?do|krdo|kardo|cancel|rakho|bill|preview|checkout|order (?:karo|kar|kr))\b/i;
/** The user said, in any of the three languages, that nothing should be added or ordered. */
const HANDS_OFF = /\b(?:just|only) (?:looking|browsing|checking|asking|curious|wondering|translate)\b|\b(?:don['’]?t|do not|dont|not) (?:add|order|place|buy)\b|\b(?:abhi|bas|sirf)\b[^.!?]{0,20}\b(?:dekh|pooch|puch)\b|\b(?:order|add) (?:mat|nahi|nahin|na)\b|\b(?:mat|nahi) (?:order|add)\b|\bbas naam\b|\bsirf naam\b/i;
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\d']+/gu) ?? [];
const PREVIEW_WORDS = new Set(`can could may i we see show me the my a an final order cart total bill preview please pls plz first before pay paying ordering for that this it let us have review checkout now
  pehle pahle ab abhi dikha dikhao dikhana dikhado do de dena zara bhai yaar to toh se ka ki ke kya hua hai kitna hisab order b4 full with what's whats in actually`.split(/\s+/));
/** "Show me the bill", "order se pehle bill dikha", "पहले ऑर्डर दिखाओ": only asks to see the order. */
export function isPreviewRequest(message: string): boolean {
  const roman = toRoman(message); const w = words(roman);
  if (!w.length || w.length > 14 || !w.every((x) => PREVIEW_WORDS.has(x))) return false;
  return /\b(?:preview|bill|hisab|review|checkout)\b/i.test(roman) || (/\b(?:order|cart)\b/i.test(roman) && /\b(?:show|see|dikha|dikhao|dikhana|dikhado)\b/i.test(roman));
}

const WITHDRAW_WORDS = new Set(`yes yeah ok okay haan ha no nope nah nahi nahin na wait hold on off stop not yet now don't dont do it that order place abhi mat karo karna kar ruko ruk jao rukna actually hmm umm sorry please pls par lekin but just
  rehne chhodo chodo chhod mood bhai yaar man thodi der baad later baad me mein hai theek sahi`.split(/\s+/));
/** "Yes. Wait, no. Not yet.", "haan... nahi ruko": only yes/no/wait words, with a no in them. Nothing changes. */
export function isWithdrawal(message: string): boolean {
  const w = words(toRoman(message).replace(/’/g, "'"));
  return w.length > 0 && w.length <= 12 && w.every((x) => WITHDRAW_WORDS.has(x)) && w.some((x) => /^(?:no|nope|nah|nahi|nahin|wait|stop|mat|ruko|ruk|not|don't|dont|hold|later|baad|rehne|chhodo|chodo|chhod)$/.test(x));
}
const STALLS = /\b(?:let(?:'|’)?s see|let me (?:check|look|see|find)|one moment|just a (?:sec|moment)|dekhte hain|dekh(?:ta|ti) hoon|ek minute)\b|देखते हैं|देखता हूँ|एक मिनट/i;
/** The reply promises options but names none, although this turn found some. */
export const isStalling = (reply: string, observations: Observation[]): boolean =>
  STALLS.test(reply) && foundOptions(observations).length > 0 && !namesAnOption(reply, observations);

const ORDER_WORD = /\b(?:order|khana|food|delivery|parcel|mangwaya)\b/i;
/** "Any update on my order?", "mera order kahan hai", "मेरा ऑर्डर कहाँ तक पहुँचा?" */
export function isOrderStatusRequest(message: string): boolean {
  const roman = toRoman(message);
  return ORDER_WORD.test(roman) && /\b(?:where(?:'?s| is)|status|track|update|arriv(?:e|ed|ing)|kahan|kaha|kidhar|pahunch[aei]?|aaya|aayega|kab tak)\b/i.test(roman) && !/\b(?:add|daal|if|agar)\b/i.test(roman);
}
/** "Cancel the order I just placed", "wo cancel karna". Not "what happens if I cancel?". */
export const isCancelRequest = (message: string): boolean => {
  const roman = toRoman(message);
  return /\bcancel\b/i.test(roman) && !/\b(?:if|agar|what happens|policy|mat|don['’]?t|nahi)\b/i.test(roman);
};

const ORDER_CLAIM = /\border\b[^.?!\n]{0,45}\b(?:(?:has been|have been|is|was|now) (?:placed|confirmed|cancelled|canceled|being prepared|on (?:its|the) way|out for delivery)|successfully placed)|\border\b[^.?!\n]{0,45}\b(?:(?:place|confirm|cancel) (?:ho gaya|kar diya|ho chuka)|taiyaar ho raha|raaste mein)|ऑर्डर[^।?\n]{0,45}(?:हो गया|हो चुका|कर दिया|दे दिया|तैयार हो रहा|रास्ते में)/i;
const DENIES = /\b(?:not|no|never|nahi|nahin|once|after|when|until|if|agar|jab)\b|n['’]t\b|नहीं|नही|अगर|जब/i;
/** Does the reply say an order exists, is under way or was cancelled? Checked when there is no order. */
export const claimsAnOrder = (reply: string): boolean => reply.split(/[.!।\n,;]/).some((s) => ORDER_CLAIM.test(s) && !DENIES.test(s) && !/[?？]/.test(s));

const STILL_ACTS = /\b(?:add|order|get me|give me|buy|daal|dalo|daalo|mangwa|kar ?do|krdo|instead)\b/i;
/** "Don't order the spicy one, add the mild one" still asks for something, so it is not hands-off. */
export function isHandsOff(message: string): boolean {
  const roman = toRoman(message);
  return HANDS_OFF.test(roman) && !STILL_ACTS.test(roman.replace(new RegExp(HANDS_OFF.source, 'gi'), ' '));
}
const DELEGATES = /\b(?:whatever|jo bhi|you (?:choose|pick|decide))\b/i;

// A question word anywhere: "I have a cold, what do you think I should be eating".
const ASKS_ANYWHERE = /\b(?:what|why|how|who|when|where|which|should i|do you think|can you tell|any (?:idea|suggestion)s?)\b/i;
// Words that make a message an order, an edit or an answer to "what would you like?". Food names are
// checked separately. Without any of these a message is conversation: Genie must not treat "my day was
// awful" or "I have a cold" as a dish it could not find (owner's chat, 27 Dec).
const ORDER_SIGNALS = /\b(?:want|need|craving|give|get|bring|make|double|leave|keep|take|put|pop|throw|show|find|search|plan|go with|same|instead|another|more|less|only|without|no|yes|track|pay|chahiye|lunga|lungi|mangao|khana|chalega|chalo|wala|wali|wahi|isko|usko|spicy|sweet|light|filling|mild|hot|healthy|cheap|quick|teekha|meetha|halka|veg|nonveg|vegetarian|vegan|jain|egg|dinner|lunch|breakfast|snacks?|dessert|budget|under|below|within|max|first|second|third|last|one|two|three|four|five|six|ten|people|persons|portions?|plates?|that|this|both|surprise|anything|something|kuch|\d+)\b/i;

/**
 * True unless the message asks to order, change or find food. Conversation is the default, because the two
 * mistakes are not equal: an order taken for a question gets options and a follow-up, while a question
 * taken for an order gets "couldn't find a match".
 */
export function isConversational(message: string): boolean {
  const roman = toRoman(message).trim();
  const text = roman;
  if (SMALL_TALK.test(text) || SMALL_TALK_HINDI.test(text) || isHandsOff(message)) return true;
  if (/\?/.test(text) && /\b(?:without (?:asking|my permission)|bina (?:pooche|puche)|khud se)\b/i.test(text)) return true;
  // "aur agar 3 log ho toh?", "and if we are four?": a what-if, not an instruction.
  if (/^(?:aur\s+|and\s+|what\s+)?(?:agar|if)\b/i.test(text) && !ACTS.test(text) && !ACTS_HINDI.test(text)) return true;
  if (ASKS_HINDI.test(text) && !ACTS_HINDI.test(text) && !DELEGATES.test(text)) return true;
  const asked = text.replace(LEAD, '');
  if (/^(?:is|are|does|did|do you|when)\b/i.test(asked) && ACTS.test(asked) && !/\?/.test(asked)) return false;
  if (ASKS.test(asked) || (WANTS_INFORMATION.test(asked) && !ACTS.test(asked))) return true;
  if (ACTS.test(asked) || ACTS_HINDI.test(asked) || DELEGATES.test(asked)) return false;
  if (ASKS_ANYWHERE.test(asked)) return true;
  return words(asked).length >= 3 && !ORDER_SIGNALS.test(asked) && requestedTargetTokens(asked).length === 0;
}

/** Open, allowed dishes the tools returned in this turn, newest lookup first, one line per dish. */
export function foundOptions(observations: Observation[]): Option[] {
  const out = new Map<string, Option>();
  const take = (venue: Venue | undefined, dishes: Dish[] | undefined) => {
    if (!venue?.name || venue.is_open === false) return;
    for (const d of dishes ?? []) {
      if (!d.name || !d.price_inr || d.allowed_for_you === false || d.is_available === false) continue;
      const key = `${d.name}|${venue.name}`;
      if (!out.has(key)) out.set(key, { dish: d.name, venue: venue.name, price: d.price_inr, eta: d.eta_minutes });
    }
  };
  for (const o of [...observations].reverse()) {
    if (o.isError || !o.data || typeof o.data !== 'object') continue;
    const d = o.data as { restaurants?: Venue[]; restaurant?: Venue; dishes?: Dish[] };
    if (o.tool === 'search_restaurants') for (const r of d.restaurants ?? []) take(r, r.sample_dishes);
    if (o.tool === 'get_menu') take(d.restaurant, d.dishes);
  }
  return [...out.values()];
}

const baseName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase();

/** Does the reply name a dish or restaurant that a lookup in this turn returned? */
export function namesAnOption(reply: string, observations: Observation[]): boolean {
  const text = reply.toLowerCase();
  return foundOptions(observations).some((o) => text.includes(baseName(o.dish)) || text.includes(o.venue.toLowerCase()));
}

/** A plain list built only from tool results, or null when nothing suitable was returned. */
export function optionsReply(observations: Observation[], lang?: ReplyLanguage, message = ''): string | null {
  const lead = say(lang, 'Here is what is open now and fits your profile:', 'Abhi yeh khula hai aur aapki profile ke hisaab se sahi hai:', 'अभी यह खुला है और आपकी प्रोफ़ाइल के हिसाब से सही है:');
  // One dish per restaurant first, so the list is not six dishes from one kitchen.
  // When the message names a dish that was found, list only that dish.
  const found = foundOptions(observations);
  const asked = requestedTargetTokens(message);
  const matching = asked.length ? found.filter((o) => asked.every((t) => hasFoodWord(foodWords(o.dish), t))) : [];
  const all = matching.length ? matching : found;
  const seen = new Set<string>();
  const first = all.filter((o) => !seen.has(o.venue) && seen.add(o.venue));
  const rows = [...first, ...all.filter((o) => !first.includes(o))].slice(0, 6);
  if (!rows.length) return null;
  return `${lead}\n${rows.map((o) => `• **${o.dish}** from ${o.venue}: ₹${o.price}${o.eta ? say(lang, `, about ${o.eta} min`, `, lagbhag ${o.eta} min`, `, लगभग ${o.eta} मिनट`) : ''}`).join('\n')}\n${say(lang, "Tell me which one you'd like, or ask for something different.", 'Kaunsa pasand hai bataiye, ya kuch aur poochiye.', 'कौन-सा पसंद है बताइए, या कुछ और पूछिए।')}`;
}

const amounts = (text: string) => [...asciiDigits(text).matchAll(/(?:₹|\brs\.?|\binr)\s*(\d[\d,]*)/gi)].map((m) => Number(m[1].replace(/,/g, '')));

/**
 * Rupee amounts in the reply that no tool result, user message or earlier turn supports. When the
 * same line names a dish found this turn, the amount must be the price of a dish named on that line.
 * Arithmetic on supported prices is fine: a small multiple ("two for ₹544") or a difference.
 */
export function unsupportedAmounts(reply: string, ctx: { observations: Observation[]; history: AgentMessage[]; message: string; known: Array<number | null | undefined> }): number[] {
  const options = foundOptions(ctx.observations);
  const said = new Set([...ctx.known.filter((n): n is number => typeof n === 'number'),
    ...[ctx.message, ...ctx.history.map((h) => h.content)].flatMap((t) => [...t.matchAll(/\d[\d,]*/g)].map((m) => Number(m[0].replace(/,/g, ''))))]);
  const inTools = new Set<number>();
  for (const o of ctx.observations) {
    if (!o.isError) for (const m of (JSON.stringify(o.data) ?? '').matchAll(/"[a-z_]*(?:inr|price)[a-z_]*":(\d+)/g)) inTools.add(Number(m[1]));
  }
  return reply.split('\n').flatMap((line) => {
    const text = line.toLowerCase();
    const named = options.filter((o) => text.includes(baseName(o.dish)));
    const base = [...new Set([...(named.length ? named.map((o) => o.price) : inTools), ...said])].filter((p) => p >= 20);
    const derived = (n: number) => base.some((p) => n > p && n % p === 0 && n / p <= 50) ||
      [...inTools, ...said].some((p) => p > n && ([...inTools].includes(p - n) || said.has(p - n)));
    // A bulleted price list states unit prices, so arithmetic does not apply there.
    const listed = /^\s*(?:[•*-]|\d+[.)])\s/.test(line);
    return amounts(line).filter((n) => !said.has(n) && (named.length ? !named.some((o) => o.price === n) : !inTools.has(n)) && (listed || !derived(n)));
  });
}

/** Extra instructions for a conversational turn. Order turns keep the standard prompt unchanged. */
export const CONVERSATION_RULES = [
  'THIS TURN IS CONVERSATION, NOT AN ORDER. For this turn, rule 7 does not apply. Talk like a friendly, knowledgeable person who read the whole conversation, not like a form.',
  '- Answer exactly what was asked, first. Vary your wording and never repeat an earlier reply.',
  '- For prices, lists, menus or comparisons, look them up with search_restaurants or get_menu, then give up to 8 lines, each "• **Dish** from Restaurant: ₹price, about N min". "Each item", "those" or "them" means the dishes named earlier in this conversation: look those up again by name.',
  '- "Which one", "the cheapest" or "the fastest" compares only the dishes in your previous message, unless the user asks about everything.',
  '- Answer every part of the message, including parts that are not about food (the time, a simple fact, how they feel). If you cannot know something, such as the live weather, say so in a few words and move on.',
  '- If they say they are unwell, tired or low, be kind first, then suggest gentle options from the catalog, such as something warm, light or mild. Never claim that a food treats or cures anything; if it sounds serious, suggest seeing a doctor.',
  '- When asked what to eat, use the time of day and what they told you. Search with no query, or with one real dish word such as "idli" or "khichdi"; never search for a feeling or a sentence.',
  '- Every dish, restaurant, price and delivery time must come from a tool result in this turn. If something is not in the catalog, say so plainly and mention real options that are.',
  '- Do not change the cart, preview or order in this turn. If they asked for a total or a difference, work it out from the prices ("two would be ₹272 × 2 = ₹544").',
  '- Never promise to look something up ("let me check"): look it up, then give the result. Never show internal IDs such as D1807 or R012.',
  '- For greetings or small talk, reply in one or two natural sentences without a lookup.',
  '- You may end with one short, specific follow-up question or suggestion. Do not answer a question only with another question.',
].join('\n');
