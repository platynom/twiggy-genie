'use client';

/**
 * What: Browser Web Speech API hook for voice input (Mic) and spoken replies (TTS).
 * Why: Isolates feature detection, cleanup, and en-IN fallback handling from ChatPage.
 * Called by: src/app/chat/page.tsx.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { endsListening, transcriptOf, voiceErrorText, withSpeech } from './voice-text';

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechWindow = {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
};

/** Sessions in a row that ended at once with nothing heard: the browser is refusing, not pausing. */
const MAX_QUICK_ENDS = 4;

const noopSubscribe = () => () => {};

function getVoiceInSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as SpeechWindow;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

function getVoiceOutSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * `onHeard` receives everything heard since the mic was pressed, updated while the user speaks.
 * The mic stays on through pauses until the user presses it again, sends, types or leaves the page.
 */
export function useVoice(onHeard: (heard: string) => void) {
  const voiceInSupported = useSyncExternalStore(noopSubscribe, getVoiceInSupported, () => false);
  const voiceOutSupported = useSyncExternalStore(noopSubscribe, getVoiceOutSupported, () => false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const wanted = useRef(false); // the user has the mic on, even between two browser sessions
  const keptRef = useRef(''); // heard in sessions the browser has already ended
  const quickEnds = useRef(0);
  const restartTimer = useRef<number | undefined>(undefined);
  const onHeardRef = useRef(onHeard);
  useEffect(() => { onHeardRef.current = onHeard; });

  useEffect(() => {
    return () => {
      wanted.current = false;
      window.clearTimeout(restartTimer.current);
      recognitionRef.current?.abort();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  function toggleVoiceInput() {
    if (typeof window === 'undefined') return;
    const w = window as unknown as SpeechWindow;
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) {
      setVoiceNotice('Voice not supported in this browser.');
      return;
    }
    if (listening) {
      stopListening();
      recognitionRef.current?.stop(); // last words may still arrive; what was heard stays in the box
      return;
    }
    setVoiceNotice(null);
    if (voiceOutSupported) window.speechSynthesis.cancel(); // do not transcribe Genie's own voice
    wanted.current = true;
    keptRef.current = '';
    quickEnds.current = 0;
    setListening(true);
    listen(Rec);
  }

  /** One recognition session. Browsers end these after a pause, so the next one starts by itself. */
  function listen(Rec: new () => BrowserSpeechRecognition) {
    const rec = new Rec();
    const current = () => recognitionRef.current === rec;
    const startedAt = Date.now();
    let heardNow = '';
    rec.lang = 'en-IN';
    rec.interimResults = true;
    // Android repeats phrases in continuous mode; short sessions back to back do the same job there.
    rec.continuous = !/android/i.test(navigator.userAgent);
    rec.onresult = (e) => {
      if (!current()) return;
      const heard = transcriptOf(e.results);
      if (!heard) return;
      heardNow = heard;
      onHeardRef.current(withSpeech(keptRef.current, heard));
    };
    rec.onerror = (e) => {
      if (!current() || !wanted.current || !endsListening(e?.error)) return;
      setVoiceNotice(voiceErrorText(e?.error));
      stopListening();
    };
    rec.onend = () => {
      if (!current() || !wanted.current) return;
      keptRef.current = withSpeech(keptRef.current, heardNow);
      quickEnds.current = !heardNow && Date.now() - startedAt < 1000 ? quickEnds.current + 1 : 0;
      if (quickEnds.current >= MAX_QUICK_ENDS) {
        setVoiceNotice(voiceErrorText(undefined));
        stopListening();
        return;
      }
      restartTimer.current = window.setTimeout(() => { if (wanted.current) listen(Rec); }, 150 + 250 * quickEnds.current);
    };
    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setVoiceNotice(voiceErrorText(undefined));
      stopListening();
    }
  }

  function stopListening() {
    wanted.current = false;
    window.clearTimeout(restartTimer.current);
    setListening(false);
  }

  /** Stops listening and ignores anything still arriving (the message was sent or edited by hand). */
  function cancelVoiceInput() {
    stopListening();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    rec?.abort();
  }

  function toggleSpeakReplies() {
    if (!voiceOutSupported) {
      setVoiceNotice('Voice not supported in this browser.');
      return;
    }
    setVoiceNotice(null);
    if (speakReplies) window.speechSynthesis.cancel(); // "Stop reading" also stops the current reply
    setSpeakReplies((v) => !v);
  }

  function speakText(text: string) {
    if (!speakReplies || !voiceOutSupported || typeof window === 'undefined') return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, ''));
    utter.lang = 'en-IN';
    window.speechSynthesis.speak(utter);
  }

  return {
    voiceInSupported,
    voiceOutSupported,
    listening,
    speakReplies,
    voiceNotice,
    toggleVoiceInput,
    cancelVoiceInput,
    toggleSpeakReplies,
    speakText,
  };
}
