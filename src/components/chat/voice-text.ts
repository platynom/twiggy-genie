/**
 * What: Pure helpers for voice input: joining recognised speech to the draft, and plain error text.
 * Why: Kept out of the hook so they can be tested without a browser.
 * Called by: src/components/chat/useVoice.ts, src/app/chat/page.tsx.
 */

/** All phrases heard so far, final and in progress, as one line. */
export function transcriptOf(results: ArrayLike<ArrayLike<{ transcript: string }>>): string {
  return Array.from(results, (r) => r[0]?.transcript ?? '').join(' ').replace(/\s+/g, ' ').trim();
}

/** The text typed before the mic was pressed, followed by what was heard. */
export function withSpeech(typed: string, heard: string): string {
  const base = typed.trimEnd();
  return base && heard ? `${base} ${heard}` : base || heard;
}

/** Whether an error turns the mic off. Silence and a dropped session do not: listening resumes. */
export function endsListening(code: string | undefined): boolean {
  return code !== 'no-speech' && code !== 'aborted';
}

/** What to tell the user for a SpeechRecognition error code; null when nothing went wrong. */
export function voiceErrorText(code: string | undefined): string | null {
  switch (code) {
    case 'aborted': return null;
    case 'not-allowed': return 'The microphone is blocked for this site. Allow it from the icon next to the address bar, then press the mic again.';
    case 'service-not-allowed': return 'This browser does not allow speech recognition here. Try Chrome, or type instead.';
    case 'audio-capture': return 'No microphone was found. Connect one or choose it in your browser settings, then try again.';
    case 'no-speech': return 'I did not hear anything. Press the mic and speak right away.';
    case 'network': return 'Speech recognition could not be reached. Check your connection, or try Chrome; some browsers do not offer this service.';
    default: return 'Voice input stopped. Press the mic to try again, or type instead.';
  }
}
