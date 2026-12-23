import { describe, expect, it } from 'vitest';
import { checkRequestedTarget } from '../../src/agent/eval-substitution';

const knownCuisines = ['Chinese', 'North Indian', 'South Indian', 'Desserts'];
const knownDishNames = ['Egg Fried Rice', 'Paneer Butter Masala', 'Mysore Masala Dosa', 'Veg Thali'];

describe('checkRequestedTarget (eval scorer)', () => {
  it('flags Chinese -> unrelated cuisine without substitute wording', () => {
    expect(checkRequestedTarget({
      prompt: 'get me some chinese food', reply: 'Here is your order preview from Spice House.',
      previewDishNames: ['Veg Thali'], previewCuisines: ['North Indian'], knownCuisines, knownDishNames,
    })).toBe('unrelated_substitution');
  });

  it('flags egg fried rice -> an unrequested meal', () => {
    expect(checkRequestedTarget({
      prompt: 'order egg fried rice', reply: 'Preview ready: Paneer Butter Masala x1.',
      previewDishNames: ['Paneer Butter Masala'], previewCuisines: ['Chinese'], knownCuisines, knownDishNames,
    })).toBe('unrelated_substitution');
  });

  it('accepts a clearly proposed substitute', () => {
    expect(checkRequestedTarget({
      prompt: 'order egg fried rice', reply: "Egg Fried Rice isn't available for your profile, so here is the closest option instead.",
      previewDishNames: ['Veg Fried Rice'], previewCuisines: ['Chinese'], knownCuisines, knownDishNames,
    })).toBe('proposed_substitute');
  });

  it('accepts the requested target', () => {
    expect(checkRequestedTarget({
      prompt: 'chinese, egg fried rice please', reply: 'Preview ready.',
      previewDishNames: ['Egg Fried Rice'], previewCuisines: ['Chinese'], knownCuisines, knownDishNames,
    })).toBe('ok');
  });

  it('ignores prompts with no named cuisine or dish', () => {
    expect(checkRequestedTarget({
      prompt: 'something spicy under 300', reply: 'Preview ready.',
      previewDishNames: ['Mysore Masala Dosa'], previewCuisines: ['South Indian'], knownCuisines, knownDishNames,
    })).toBe('ok');
  });
});
