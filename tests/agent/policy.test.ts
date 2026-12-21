import { describe, expect, it } from 'vitest';
import {
  evaluateAskVsAct,
  evaluatePlaceOrderGate,
  isExplicitAffirmative,
} from '@/agent/policy';

describe('Genie code-level confirmation gate', () => {
  it('recognizes explicit affirmatives and rejects negatives/ambiguity', () => {
    expect(isExplicitAffirmative('yes')).toBe(true);
    expect(isExplicitAffirmative('Yes, go ahead!')).toBe(true);
    expect(isExplicitAffirmative('haan kar do')).toBe(true);
    expect(isExplicitAffirmative('haan, order kar do')).toBe(true);
    expect(isExplicitAffirmative('chalega')).toBe(true);
    expect(isExplicitAffirmative('no wait')).toBe(false);
    expect(isExplicitAffirmative('nahi ruko')).toBe(false);
    expect(isExplicitAffirmative('mat karo')).toBe(false);
    expect(isExplicitAffirmative('swap paneer for dal')).toBe(false);
    expect(isExplicitAffirmative('Order Dal Makhani')).toBe(false);
  });

  it('blocks Hinglish "haan, order kar do" if no preview was shown', () => {
    const d = evaluatePlaceOrderGate({
      previewShownInPriorTurn: false,
      latestUserMessage: 'haan, order kar do',
      requiresHighValueAck: false,
      highValueTotalInr: 300,
      highValueAskedInPriorTurn: false,
    });
    expect(d.allow).toBe(false);
    expect(d.reasonCode).toBe('PREVIEW_NOT_SHOWN');
  });

  it('blocks place_order if preview was not shown in a prior turn', () => {
    const d = evaluatePlaceOrderGate({
      previewShownInPriorTurn: false,
      latestUserMessage: 'yes',
      requiresHighValueAck: false,
      highValueTotalInr: 300,
      highValueAskedInPriorTurn: false,
    });
    expect(d.allow).toBe(false);
    expect(d.reasonCode).toBe('PREVIEW_NOT_SHOWN');
  });

  it('blocks place_order without explicit affirmative even after preview', () => {
    const d = evaluatePlaceOrderGate({
      previewShownInPriorTurn: true,
      latestUserMessage: 'make it two',
      requiresHighValueAck: false,
      highValueTotalInr: 300,
      highValueAskedInPriorTurn: false,
    });
    expect(d.allow).toBe(false);
    expect(d.reasonCode).toBe('USER_NOT_CONFIRMED');
  });

  it('allows normal order after preview + yes', () => {
    const d = evaluatePlaceOrderGate({
      previewShownInPriorTurn: true,
      latestUserMessage: 'yes',
      requiresHighValueAck: false,
      highValueTotalInr: 320,
      highValueAskedInPriorTurn: false,
    });
    expect(d.allow).toBe(true);
  });

  it('enforces second explicit confirmation above ₹2,000', () => {
    const blocked = evaluatePlaceOrderGate({
      previewShownInPriorTurn: true,
      latestUserMessage: 'yes',
      requiresHighValueAck: true,
      highValueTotalInr: 2250,
      highValueAskedInPriorTurn: false,
    });
    expect(blocked.allow).toBe(false);
    expect(blocked.reasonCode).toBe('HIGH_VALUE_RECONFIRM_REQUIRED');

    const allowed = evaluatePlaceOrderGate({
      previewShownInPriorTurn: true,
      latestUserMessage: 'yes, confirm ₹2250',
      requiresHighValueAck: true,
      highValueTotalInr: 2250,
      highValueAskedInPriorTurn: true,
    });
    expect(allowed.allow).toBe(true);
  });
});

describe('Genie ask-vs-act policy', () => {
  it('asks when a required slot is missing or >=2 materially different options match', () => {
    expect(evaluateAskVsAct({ candidateCount: 1, missingSlot: 'city' }).action).toBe('ASK');
    const amb = evaluateAskVsAct({
      candidateCount: 3,
      candidateLabels: ['Dal Makhani', 'Paneer Tikka', 'Chole'],
    });
    expect(amb.action).toBe('ASK');
    expect(amb.question).toContain('3 matching options');
  });

  it('acts when a single unambiguous compliant option exists', () => {
    const d = evaluateAskVsAct({ candidateCount: 1, candidateLabels: ['Sattvik Jain Thali'] });
    expect(d.action).toBe('ACT');
    expect(d.assumption).toContain('Sattvik Jain Thali');
  });
});

describe('explicit confirmations in English and Hinglish', () => {
  it.each([
    ['yes', true], ['yes please', true], ['go ahead', true], ['OK.', true], ['confirm the order', true],
    ['no', false], ['nope', false], ['do not order', false], ['hold on', false], ['yes, but wait', false],
  ] as const)('recognizes English %s', (phrase, expected) => {
    expect(isExplicitAffirmative(phrase)).toBe(expected);
  });

  it.each([
    ['haan, order kar do na', true], ['haan na', true], ['theek hai', true], ['confirm kar do', true],
    ['kar do na!', true], ['na', false], ['nahi', false], ['mat karo', false],
    ['haan, nahi karna', false], ['haan na na', false],
  ] as const)('recognizes Hinglish %s', (phrase, expected) => {
    expect(isExplicitAffirmative(phrase)).toBe(expected);
  });
});
