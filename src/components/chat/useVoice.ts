'use client';

/**
 * What: Browser Web Speech API hook for voice input (Mic) and spoken replies (TTS).
 * Why: Isolates feature detection, cleanup, and en-IN fallback handling from ChatPage.
 * Called by: src/app/chat/page.tsx.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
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

export function useVoice(onTranscript: (transcript: string) => void) {
  const voiceInSupported = useSyncExternalStore(noopSubscribe, getVoiceInSupported, () => false);
  const voiceOutSupported = useSyncExternalStore(noopSubscribe, getVoiceOutSupported, () => false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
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
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    setVoiceNotice(null);
    const rec = new Rec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) onTranscript(transcript);
    };
    rec.onerror = () => {
      setVoiceNotice('Could not capture voice input. You can type instead.');
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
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
    toggleSpeakReplies,
    speakText,
  };
}
