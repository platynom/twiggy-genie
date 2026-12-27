'use client';

/**
 * What: Browser Web Speech API hook for voice input (Mic) and spoken replies (TTS).
 * Why: Isolates feature detection, cleanup, and en-IN fallback handling from ChatPage.
 * Called by: src/app/chat/page.tsx.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { transcriptOf, voiceErrorText } from './voice-text';

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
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

const noopSubscribe = () => () => {};

function getVoiceInSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as SpeechWindow;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

function getVoiceOutSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/** `onHeard` receives everything heard since the mic was pressed, updated while the user speaks. */
export function useVoice(onHeard: (heard: string) => void) {
  const voiceInSupported = useSyncExternalStore(noopSubscribe, getVoiceInSupported, () => false);
  const voiceOutSupported = useSyncExternalStore(noopSubscribe, getVoiceOutSupported, () => false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  useEffect(() => {
    return () => {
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
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop(); // keeps what was heard so far
      setListening(false);
      return;
    }
    setVoiceNotice(null);
    if (voiceOutSupported) window.speechSynthesis.cancel(); // do not transcribe Genie's own voice
    const rec = new Rec();
    const current = () => recognitionRef.current === rec;
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.onresult = (e) => {
      const heard = transcriptOf(e.results);
      if (current() && heard) onHeard(heard);
    };
    rec.onerror = (e) => {
      if (!current()) return;
      setVoiceNotice(voiceErrorText(e?.error));
      setListening(false);
    };
    rec.onend = () => { if (current()) setListening(false); };
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setVoiceNotice(voiceErrorText(undefined));
      setListening(false);
    }
  }

  /** Stops listening and ignores anything still arriving (the message was sent or edited by hand). */
  function cancelVoiceInput() {
    const rec = recognitionRef.current;
    if (!rec) return;
    recognitionRef.current = null;
    rec.abort();
    setListening(false);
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
