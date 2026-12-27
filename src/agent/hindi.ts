/**
 * What: Reads Hindi (Devanagari) and Roman Hinglish for the code-level checks: numbers ("तीन सौ" ->
 *       300), yes/no, limits, allergies and quantities, as one Roman form the existing parsers know.
 *       Also decides which language a reply should use.
 * Why: Those checks only understood Roman text. "हाँ" could never confirm an order, "तीन सौ रुपये से
 *      ज़्यादा नहीं" was not enforced as a limit, and "ande se allergy" was not enforced at all
 *      (multilingual benchmark, 27 Dec). One normaliser keeps the rules themselves in one place.
 * Limits: a word list, not a translator. Unknown Devanagari words stay as they are, so a strict check
 *         such as "is this a plain yes?" fails closed on them. The model always gets the original text.
 * Called by: policy.ts, spend-cap.ts, unavailable-order.ts, conversation.ts, mock-parsers.ts, loop.ts.
 */

const WORDS: Record<string, string> = {
  'हाँ': 'haan', 'हां': 'haan', 'हा': 'haan', 'जी': 'ji', 'ठीक': 'theek', 'सही': 'sahi', 'पक्का': 'pakka', 'बिल्कुल': 'bilkul', 'बिलकुल': 'bilkul', 'चलेगा': 'chalega',
  'नहीं': 'nahi', 'नही': 'nahi', 'ना': 'na', 'न': 'na', 'मत': 'mat', 'रुको': 'ruko', 'रुक': 'ruko', 'लेकिन': 'lekin', 'पर': 'par', 'अगर': 'agar', 'बदल': 'badal', 'रद्द': 'cancel', 'कैंसल': 'cancel', 'कैंसिल': 'cancel',
  'कर': 'kar', 'करो': 'karo', 'करें': 'karo', 'करना': 'karna', 'कीजिए': 'kijiye', 'दो': 'do', 'दीजिए': 'dijiye', 'दे': 'de', 'लो': 'lo', 'पिछले': 'pichhle', 'पिछली': 'pichhle', 'शुक्रवार': 'friday', 'याद': 'yaad', 'वाला': 'wala', 'वाली': 'wali', 'पहले': 'pehle', 'सस्ता': 'sasta', 'चीज़': 'cheez', 'नाम': 'naam', 'मीठा': 'meetha', 'हल्का': 'halka', 'लीजिए': 'lo', 'देना': 'dena', 'है': 'hai', 'हैं': 'hain', 'हूँ': 'hoon', 'हूं': 'hoon', 'था': 'tha', 'थे': 'the_', 'हो': 'ho',
  'ऑर्डर': 'order', 'आर्डर': 'order', 'ओर्डर': 'order', 'मँगवा': 'mangwa', 'मंगवा': 'mangwa', 'मँगा': 'mangwa', 'मंगा': 'mangwa', 'मँगवाओ': 'mangwa', 'मंगवाओ': 'mangwa', 'कन्फर्म': 'confirm', 'कंफर्म': 'confirm', 'पुष्टि': 'confirm', 'करता': 'karta', 'करती': 'karti', 'जल्दी': 'jaldi', 'अभी': 'abhi', 'अब': 'ab',
  'का': 'ka', 'की': 'ki', 'के': 'ke', 'को': 'ko', 'से': 'se', 'में': 'me', 'मैं': 'main', 'मुझे': 'mujhe', 'मेरा': 'mera', 'मेरी': 'meri', 'मेरे': 'mere', 'ही': 'hi_', 'भी': 'bhi', 'और': 'aur', 'या': 'ya', 'बस': 'bas', 'सिर्फ': 'sirf', 'सिर्फ़': 'sirf', 'कुल': 'total', 'पूरे': 'poore', 'पूरा': 'poora', 'बहुत': 'bahut', 'तेज़': 'severe', 'तेज': 'severe',
  'रुपये': 'rupaye', 'रुपए': 'rupaye', 'रूपये': 'rupaye', 'रुपया': 'rupaye', 'बजट': 'budget', 'अंदर': 'andar', 'अन्दर': 'andar', 'तक': 'tak', 'कम': 'kam', 'ज़्यादा': 'zyada', 'ज्यादा': 'zyada', 'अधिक': 'zyada', 'ऊपर': 'upar', 'खर्च': 'kharch', 'ख़र्च': 'kharch',
  'सौ': 'sau', 'हज़ार': 'hazaar', 'हजार': 'hazaar', 'डेढ़': 'dedh', 'ढाई': 'dhai', 'साढ़े': 'sadhe', 'सवा': 'sava', 'एक': 'ek', 'तीन': 'teen', 'चार': 'char', 'पाँच': 'paanch', 'पांच': 'paanch', 'छह': 'chhe', 'छः': 'chhe', 'छे': 'chhe', 'सात': 'saat', 'आठ': 'aath', 'नौ': 'nau', 'दस': 'das', 'ग्यारह': 'gyarah', 'बारह': 'barah', 'पंद्रह': 'pandrah', 'पन्द्रह': 'pandrah', 'सोलह': 'solah', 'अठारह': 'atharah', 'बीस': 'bees', 'पच्चीस': 'pachees', 'तीस': 'tees', 'चालीस': 'chalis', 'पचास': 'pachas',
  'एलर्जी': 'allergy', 'ऐलर्जी': 'allergy', 'अलर्जी': 'allergy', 'एलर्जिक': 'allergic', 'बिना': 'bina', 'अंडे': 'egg', 'अंडा': 'egg', 'अण्डे': 'egg', 'अण्डा': 'egg', 'अंडों': 'egg', 'दूध': 'milk', 'डेयरी': 'dairy', 'मूँगफली': 'peanut', 'मूंगफली': 'peanut', 'सोया': 'soy', 'गेहूँ': 'wheat', 'गेहूं': 'wheat', 'ग्लूटेन': 'gluten', 'काजू': 'cashew', 'बादाम': 'almond', 'झींगा': 'prawn', 'झींगे': 'prawn', 'तिल': 'sesame', 'मेवे': 'tree nut', 'मेवा': 'tree nut', 'नट्स': 'nuts',
  'क्या': 'kya', 'कौन': 'kaun', 'कौनसा': 'kaunsa', 'कौन-सा': 'kaunsa', 'कितना': 'kitna', 'कितने': 'kitne', 'कितनी': 'kitni', 'कब': 'kab', 'कहाँ': 'kahan', 'कहां': 'kahan', 'कैसे': 'kaise', 'क्यों': 'kyun', 'बताओ': 'batao', 'बताइए': 'batao', 'बताना': 'batana', 'बता': 'bata', 'दिखाओ': 'dikhao', 'दिखाइए': 'dikhao', 'दिखाना': 'dikhana', 'दिखा': 'dikha', 'देख': 'dekh', 'रहा': 'raha', 'रही': 'rahi', 'पूछ': 'pooch', 'भाव': 'rate', 'दाम': 'rate', 'सुझाव': 'suggest', 'सुझाओ': 'suggest', 'मेन्यू': 'menu', 'मेनू': 'menu', 'सवाल': 'sawaal', 'हिसाब': 'bill', 'बिल': 'bill', 'नमस्ते': 'namaste', 'धन्यवाद': 'thanks', 'शुक्रिया': 'thanks',
  'डाल': 'daal', 'डालो': 'daalo', 'डालना': 'daalna', 'जोड़': 'add', 'जोड़ो': 'add', 'जोड़ना': 'add', 'हटा': 'hata', 'हटाओ': 'hatao', 'हटाना': 'hatana', 'निकाल': 'nikaal', 'चाहिए': 'chahiye', 'कुछ': 'kuch', 'कोई': 'koi', 'अच्छा': 'achha', 'बढ़िया': 'badhiya', 'सा': 'sa', 'मस्त': 'mast', 'खाना': 'khana', 'भूख': 'bhookh', 'लगी': 'lagi', 'सकते': 'sakte', 'सकता': 'sakta', 'सकती': 'sakti', 'मिलेगा': 'milega', 'मिलेगी': 'milegi', 'दोनों': 'dono', 'वही': 'wahi', 'वो': 'wo', 'वह': 'wo', 'ये': 'ye', 'यह': 'ye',
  'मसाला': 'masala', 'डोसा': 'dosa', 'डोसे': 'dosa', 'इडली': 'idli', 'वड़ा': 'vada', 'वड़े': 'vada', 'रोल': 'roll', 'पनीर': 'paneer', 'चिली': 'chilli', 'बिरयानी': 'biryani', 'राइस': 'rice', 'चावल': 'rice', 'लेमन': 'lemon', 'जीरा': 'jeera', 'फ्राइड': 'fried', 'शेज़वान': 'schezwan', 'नूडल्स': 'noodles',
  'गुलाब': 'gulab', 'जामुन': 'jamun', 'पाव': 'pav', 'भाजी': 'bhaji', 'पानी': 'pani', 'पूरी': 'puri', 'दाल': 'dal', 'मखनी': 'makhani', 'कड़ाही': 'kadai', 'चिक्की': 'chikki', 'फ्रूट': 'fruit', 'कस्टर्ड': 'custard', 'पिज़्ज़ा': 'pizza', 'पिज्जा': 'pizza', 'मोमो': 'momo', 'बर्गर': 'burger', 'थाली': 'thali',
  'अरे': 'arre', 'रहने': 'rehne', 'छोड़ो': 'chhodo', 'पहुँचा': 'pahuncha', 'पहुंचा': 'pahuncha', 'आया': 'aaya', 'आएगा': 'aayega', 'वैसा': 'waisa', 'मँगवाया': 'mangwaya', 'मंगवाया': 'mangwaya', 'किया': 'kiya', 'दिया': 'diya', 'प्रीव्यू': 'preview', 'अंतिम': 'final', 'ज़रा': 'zara', 'इसको': 'isko', 'इसे': 'isko', 'उसे': 'usko', 'उसको': 'usko', 'जो': 'jo',
  'कार्ट': 'cart', 'टोकरी': 'cart', 'खाली': 'khali', 'तीखा': 'teekha', 'शाकाहारी': 'veg', 'जैन': 'jain', 'चिकन': 'chicken', 'मटन': 'mutton',
};
const KEYED = new Map(Object.entries(WORDS).map(([k, v]) => [k.normalize('NFC'), v]));

const UNITS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10, dus: 10, gyarah: 11, barah: 12,
  tera: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20, pachees: 25, tees: 30, chalis: 40, pachas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90,
};
const UNIT = Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|');
const HUNDREDS = new RegExp(String.raw`\b(?:(dedh|dhai|(?:sadhe|sava)\s+(?:${UNIT}|\d+)|${UNIT}|\d{1,2})\s+)?(sau|hazaar|hazar|hajar)\b(?:\s+(pachas|pachees|${UNIT})(?!\s+(?:kar|sau|hazaar))\b)?`, 'gi');
const unitValue = (w: string): number => {
  const [a, b] = w.toLowerCase().split(/\s+/);
  if (a === 'dedh') return 1.5;
  if (a === 'dhai') return 2.5;
  if (a === 'sadhe') return (UNITS[b] ?? Number(b)) + 0.5;
  if (a === 'sava') return (UNITS[b] ?? Number(b)) + 0.25;
  return UNITS[a] ?? Number(a);
};

/** Devanagari digits as ASCII; everything else unchanged. */
export const asciiDigits = (text: string): string => text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

/** The message as the code-level parsers read it. Plain English text comes back unchanged. */
export function toRoman(message: string): string {
  let text = asciiDigits(message);
  if (/[\u0900-\u097F]/.test(text)) {
    text = text.normalize('NFC').replace(/।/g, '.').replace(/[\u0900-\u0963\u0970-\u097F]+/g, (w) => KEYED.get(w) ?? KEYED.get(w.normalize('NFD').normalize('NFC')) ?? w)
      .replace(/_(?=\W|$)/g, '');
  }
  return text.replace(HUNDREDS, (whole, n: string | undefined, scale: string, rest: string | undefined) => {
    const value = (n ? unitValue(n) : 1) * (/^sau$/i.test(scale) ? 100 : 1000) + (rest ? unitValue(rest) : 0);
    return Number.isFinite(value) ? String(Math.round(value)) : whole;
  });
}

const HINGLISH = /\b(?:hai|hain|kya|kitn[aei]|kaun(?:sa|si)?|kaha?n?|kaise|kyu?n|mujhe|mera|meri|mere|chahiye|karo|kar|karna|krdo|krna|kr|kardo|daal(?:o|na)?|dalo|daldo|dal|hata(?:o)?|dikha(?:o|na)?|bata(?:o|na)?|nahi|nahin|nhi|haan|bhai|yaar|yar|kuch|koi|achha|accha|acha|theek|thik|teekha|mangwa(?:o|na|u)?|abhi|aur|bas|raha|rahi|rha|hoon|wala|wali|wale|woh|wo|ye|yeh|isko|usko|ek|teen|se|ka|ki|ke|ko|mein|bhi|jaldi|sasta|kam|zyada|chalega|ruko|mat|dost|liye|toh|phir|fir|pehle|dobara|lagega|milega|lunga|lungi|arre?y?|namaste|shukriya)\b/gi;
export type ReplyLanguage = 'en' | 'hinglish' | 'hi';

/** Language of the reply: the message's own, or the conversation's when the message carries none ("ok", "2"). */
export function replyLanguage(message: string, previous?: ReplyLanguage): ReplyLanguage {
  const devanagari = (message.match(/[\u0900-\u097F]/g) ?? []).length;
  const latin = (message.match(/[A-Za-z]/g) ?? []).length;
  // Restaurant and dish names are often typed in Latin inside a Hindi sentence.
  if (devanagari >= 3 && devanagari * 2 >= latin) return 'hi';
  const words = message.match(/[A-Za-z']+/g) ?? [];
  if (/\b(?:daal|dal|kar|de|hata|mangwa|dikha|bata|jod|rakh|rehne) (?:do|de|dena|dijiye)\b|\b(?:dal|daal|kr|kar|hata|bata|dikha)d[eo]\b/i.test(message)) return 'hinglish';
  const hits = (message.match(HINGLISH) ?? []).length + (devanagari >= 3 ? 1 : 0);
  if (hits >= 2 || (hits === 1 && words.length <= 4)) return 'hinglish';
  if (words.length >= 3) return 'en';
  return previous ?? 'en';
}

/** Picks the wording for the reply language. Every system-written sentence goes through this. */
export const say = (lang: ReplyLanguage | undefined, en: string, hinglish: string, hi: string): string =>
  (lang === 'hi' ? hi : lang === 'hinglish' ? hinglish : en);

export const LANGUAGE_RULE: Record<ReplyLanguage, string> = {
  en: 'LANGUAGE FOR THIS REPLY: natural English.',
  hinglish: 'LANGUAGE FOR THIS REPLY: casual Roman-script Hinglish, the way a friendly Indian app speaks ("Yeh ₹272 ka hai", "Kaunsa add karun?"). Latin letters only: never Devanagari or Urdu script. Keep dish and restaurant names as written.',
  hi: 'LANGUAGE FOR THIS REPLY: simple everyday Hindi in Devanagari script ("यह ₹272 का है", "कौन-सा जोड़ूँ?"), not formal textbook Hindi and never Urdu script. Keep dish and restaurant names in Latin letters exactly as the tools return them, and numbers as digits (₹272).',
};
