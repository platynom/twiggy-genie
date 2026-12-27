import { describe, expect, it } from 'vitest';
import { transcriptOf, voiceErrorText, withSpeech } from '@/components/chat/voice-text';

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
  it('names the cause of each failure and stays silent when the user stopped it', () => {
    expect(voiceErrorText('aborted')).toBeNull();
    expect(voiceErrorText('not-allowed')).toContain('blocked');
    expect(voiceErrorText('audio-capture')).toContain('No microphone');
    expect(voiceErrorText('network')).toContain('could not be reached');
    expect(new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'no-speech', 'network', undefined].map(voiceErrorText)).size).toBe(6);
  });
});
