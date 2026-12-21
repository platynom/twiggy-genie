/**
 * What: Executes a single live LLM step (Gemini primary -> Groq fallback) at temperature 0.
 * Why: Provides resilient multi-provider tool calling with 429 retry and daily-quota fail-fast.
 * Called by: src/agent/loop.ts (re-exports key/lockout helpers for quota-guard tests).
 */

import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { generateText } from 'ai';
import {
  getGeminiApiKey,
  getGeminiModel,
  getGroqApiKey,
  getGroqModel,
  type LlmKeyScope,
} from './llm-keys';
import { DEFAULT_RETRY_DELAYS_MS, PROD_RETRY_DELAYS_MS, withRateLimitRetry } from './retry';
import { buildAiSdkTools, buildSystemPrompt, formatConversationPrompt } from './system-prompt';
import type { AgentMessage, UserProfileSummary } from './types';

export {
  canUseMockProvider,
  getGeminiApiKey,
  getGeminiModel,
  getGroqApiKey,
  getGroqModel,
  hasLiveLlmKey,
  NO_LIVE_KEY_USER_MESSAGE,
  RATE_LIMIT_USER_MESSAGE,
  resolveGeminiKey,
  resolveGroqKey,
  type LlmKeyScope,
} from './llm-keys';

interface ProviderStepDecision {
  provider: 'gemini' | 'groq' | 'mock';
  model: string;
  toolCall?: { tool: string; args: Record<string, unknown> };
  reply?: string;
  inputTokens: number;
  outputTokens: number;
  rateLimit429Count: number;
  llmCalls: number;
}

export async function runLiveLlmStep(opts: {
  profile: UserProfileSummary;
  history: AgentMessage[];
  userMessage: string;
  toolObservations: Array<{ tool: string; isError: boolean; data: unknown }>;
  keyScope?: LlmKeyScope;
  clarificationAnswered?: boolean;
}): Promise<ProviderStepDecision> {
  const scope: LlmKeyScope = opts.keyScope ?? 'prod';
  const geminiKey = getGeminiApiKey(scope);
  const groqKey = getGroqApiKey(scope);
  const geminiModel = getGeminiModel();
  const groqModel = getGroqModel();
  const tools = buildAiSdkTools();
  const system = buildSystemPrompt(opts.profile, opts.clarificationAnswered);
  const prompt = formatConversationPrompt(opts.history, opts.userMessage, opts.toolObservations);

  const candidates: Array<{
    provider: 'gemini' | 'groq';
    modelName: string;
    call: () => ReturnType<typeof generateText>;
  }> = [];

  // Keep retries observable and avoid stacking SDK retries on top of our own backoff.
  const requestOptions = () => ({
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(scope === 'prod' ? 12_000 : 45_000),
  });

  if (geminiKey) {
    const google = createGoogleGenerativeAI({ apiKey: geminiKey });
    candidates.push({
      provider: 'gemini',
      modelName: geminiModel,
      call: () => generateText({ model: google(geminiModel), system, prompt, tools, temperature: 0, ...requestOptions() }),
    });
  }

  if (groqKey) {
    const groq = createGroq({ apiKey: groqKey });
    candidates.push({
      provider: 'groq',
      modelName: groqModel,
      call: () => generateText({ model: groq(groqModel), system, prompt, tools, temperature: 0, ...requestOptions() }),
    });
  }

  if (candidates.length === 0) {
    throw new Error('NO_LIVE_LLM_KEY');
  }

  let lastErr: unknown;
  let total429 = 0;
  let llmCalls = 0;
  for (const c of candidates) {
    try {
      const { value: res, retries429 } = await withRateLimitRetry(
        () => {
          llmCalls += 1;
          return c.call();
        },
        {
          delaysMs: scope === 'prod' ? PROD_RETRY_DELAYS_MS : DEFAULT_RETRY_DELAYS_MS,
          onRetry: (attempt, delayMs) => {
            console.warn(`[llm 429] ${c.provider}/${c.modelName} attempt=${attempt}, retrying in ${delayMs}ms`);
          },
        },
      );
      total429 += retries429;
      const inputTokens = res.usage?.inputTokens ?? 0;
      const outputTokens = res.usage?.outputTokens ?? 0;
      const firstCall = res.toolCalls?.[0];
      if (firstCall) {
        return {
          provider: c.provider,
          model: c.modelName,
          toolCall: {
            tool: firstCall.toolName,
            args: (firstCall.input ?? {}) as Record<string, unknown>,
          },
          inputTokens,
          outputTokens,
          rateLimit429Count: total429,
          llmCalls,
        };
      }
      return {
        provider: c.provider,
        model: c.modelName,
        reply: res.text?.trim() || 'How else can I help with your order?',
        inputTokens,
        outputTokens,
        rateLimit429Count: total429,
        llmCalls,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
