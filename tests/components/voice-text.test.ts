import { describe, expect, it } from 'vitest';
import { endsListening, transcriptOf, voiceErrorText, withSpeech } from '@/components/chat/voice-text';

const heard = (...t: string[]) => t.map((transcript) => [{ transcript }]);

describe('voice input text', () => {
  it('joins every phrase, not only the first', () => {
    expect(transcriptOf(heard('vegetarian dinner', ' under 400 rupees'))).toBe('vegetarian dinner under 400 rupees');
    expect(transcriptOf([])).toBe('');
  });
  it('keeps typed text and replaces the spoken part as it is refined', () => {
    expect(withSpeech('order ', 'paneer')).toBe('order paneer');
    expect(withSpeech('order ', 'paneer tikka')).toBe('order paneer tikka');
    expect(withSpeech('', 'paneer tikka')).toBe('paneer tikka');
    expect(withSpeech('order', '')).toBe('order');
  });
  it('keeps earlier phrases when the browser starts a new session', () => {
    const kept = withSpeech('', transcriptOf(heard('paneer tikka')));
    expect(withSpeech(kept, transcriptOf(heard('and two rotis')))).toBe('paneer tikka and two rotis');
    expect(withSpeech(kept, '')).toBe('paneer tikka');
  });
  it('stays on through silence and turns off for real failures', () => {
    expect(['no-speech', 'aborted'].some(endsListening)).toBe(false);
    expect(['not-allowed', 'service-not-allowed', 'audio-capture', 'network', undefined].every(endsListening)).toBe(true);
  });
  it('names the cause of each failure and stays silent when the user stopped it', () => {
    expect(voiceErrorText('aborted')).toBeNull();
    expect(voiceErrorText('not-allowed')).toContain('blocked');
    expect(voiceErrorText('audio-capture')).toContain('No microphone');
    expect(voiceErrorText('network')).toContain('could not be reached');
    expect(new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'no-speech', 'network', undefined].map(voiceErrorText)).size).toBe(6);
  });
});
