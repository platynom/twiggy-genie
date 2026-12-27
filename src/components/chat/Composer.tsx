'use client';

/**
 * What: The chat message composer: auto-growing text area, Enter to send (Shift+Enter for a new
 *       line), voice input and read-aloud toggles, and a busy state that blocks duplicate sends.
 * Why: Replaces the single-line input and text "Mic"/"TTS" buttons. The microphone is only
 *      requested when the user presses the mic button; speech appears in the text area as it is heard,
 *      and the mic stays on until the user presses stop.
 * Called by: src/app/chat/page.tsx.
 */
import { useEffect, useRef } from 'react';
import { Icon } from '../ui/Icon';

interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  listening: boolean;
  speakReplies: boolean;
  voiceInSupported: boolean;
  voiceOutSupported: boolean;
  onToggleMic: () => void;
  onToggleSpeak: () => void;
}

export function Composer(p: ComposerProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [p.value]);

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); p.onSend(); }}
      className="flex items-end gap-1.5 rounded-2xl border border-white/10 bg-ink-900 p-1.5 shadow-soft transition focus-within:border-brand-400/60"
    >
      <button type="button" onClick={p.onToggleMic} aria-pressed={p.listening}
        aria-label={p.listening ? 'Stop listening' : 'Speak your order'}
        title={p.voiceInSupported ? (p.listening ? 'Stop listening' : 'Speak your order') : 'Voice input is not supported in this browser'}
        className={`relative flex h-10 w-10 flex-none items-center justify-center rounded-full transition ${p.listening ? 'bg-rani text-(--on-brand)' : 'text-muted hover:bg-brand-500/15 hover:text-fg'}`}>
        {p.listening ? (
          <>
            <span className="absolute inset-0 animate-ping rounded-full bg-rani/50 [animation-duration:1.6s]" aria-hidden="true" />
            <span className="relative h-3.5 w-3.5 rounded-[4px] bg-current" aria-hidden="true" />
          </>
        ) : <Icon name="mic" size={19} />}
      </button>
      {p.listening && (
        <span className="flex h-10 flex-none items-center gap-[3px] px-1" aria-hidden="true">
          {[10, 18, 24, 14, 20].map((h, i) => (
            <span key={i} className="w-[3px] animate-pulse rounded-full bg-rani" style={{ height: h, animationDelay: `${i * 130}ms`, animationDuration: `${700 + (i % 3) * 160}ms` }} />
          ))}
        </span>
      )}
      <button type="button" onClick={p.onToggleSpeak} aria-pressed={p.speakReplies}
        aria-label={p.speakReplies ? 'Stop reading replies aloud' : 'Read replies aloud'}
        title={p.voiceOutSupported ? (p.speakReplies ? 'Replies are read aloud' : 'Read replies aloud') : 'Read-aloud is not supported in this browser'}
        className={`flex h-10 w-10 flex-none items-center justify-center rounded-xl transition ${p.speakReplies ? 'bg-ok/10 text-ok ring-1 ring-ok/40' : 'text-muted hover:bg-white/[0.05] hover:text-fg'}`}>
        <Icon name={p.speakReplies ? 'speaker' : 'speaker-off'} size={19} />
      </button>
      <textarea
        ref={ref}
        rows={1}
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); p.onSend(); }
        }}
        aria-label="Message Genie"
        placeholder={p.listening ? 'Listening… press stop when done' : 'Ask Genie… e.g. "spicy veg under ₹300"'}
        className="max-h-40 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-5 text-fg outline-none placeholder:text-subtle"
      />
      <button type="submit" disabled={p.sending || !p.value.trim()} aria-label="Send"
        className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-brand-500 text-(--on-brand) transition hover:bg-brand-400 disabled:bg-ink-700 disabled:text-subtle">
        {p.sending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon name="send" size={19} strokeWidth={2.2} />}
        <span className="sr-only">Send</span>
      </button>
    </form>
  );
}
