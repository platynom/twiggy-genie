import { describe, expect, it } from 'vitest';
import { findClosestModel, isLikelyGroqToolModel } from '@/agent/llm-check';

describe('LLM model check helpers', () => {
  it('returns exact match when configured model exists', () => {
    expect(findClosestModel('gemini-2.5-flash', ['gemini-2.5-pro', 'gemini-2.5-flash'])).toBe(
      'gemini-2.5-flash',
    );
  });

  it('returns closest available tool-capable model when configured model is missing', () => {
    const closest = findClosestModel('gemini-2.0-flash-old', [
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-1.5-pro',
    ]);
    expect(closest).toBe('gemini-2.5-flash');

    const groqClosest = findClosestModel('llama-3.1-70b-versatile', [
      'gemma2-9b-it',
      'llama-3.3-70b-versatile',
      'mixtral-8x7b-32768',
    ]);
    expect(groqClosest).toBe('llama-3.3-70b-versatile');
  });

  it('filters out non-tool Groq models (whisper, guard, tts, embed)', () => {
    expect(isLikelyGroqToolModel('whisper-large-v3')).toBe(false);
    expect(isLikelyGroqToolModel('llama-guard-3-8b')).toBe(false);
    expect(isLikelyGroqToolModel('llama-3.3-70b-versatile')).toBe(true);
  });
});
