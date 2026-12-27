/**
 * What: Executes a single live LLM step (Gemini primary, optional alternate Gemini, then Groq) at temperature 0.
 * Why: Provides resilient multi-provider tool calling with bounded routing and daily-quota cooldown.
 * Called by: src/agent/loop.ts (re-exports key/lockout helpers for quota-guard tests).
 */

import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { generateText, type LanguageModel, type ToolSet } from 'ai';
import {
  getGeminiApiKey,
  getConfiguredModelRoutes,
  getGroqApiKey,
  type LlmKeyScope,
} from './llm-keys';
import { ModelCapacity, type ModelCooldown, type ModelRoute } from './model-capacity';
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
  /** The model returned no text; `reply` is only a placeholder. */
  empty?: boolean;
  inputTokens: number;
  outputTokens: number;
  rateLimit429Count: number;
  llmCalls: number;
}

// Production cooldowns are shared by turns inside this warm function instance.
const productionCooldowns = new Map<string, ModelCooldown>();

export function createProductionCapacity(): ModelCapacity {
  return new ModelCapacity({ maxAttempts: 10, cooldowns: productionCooldowns });
}

export function generateLive(opts: {
  scope: LlmKeyScope;
  capacity: ModelCapacity;
  system: string;
  prompt: string;
  tools: ToolSet;
  answerOnly?: boolean;
  deadline?: number;
}) {
  const geminiKey = getGeminiApiKey(opts.scope);
  const groqKey = getGroqApiKey(opts.scope);
  const google = geminiKey ? createGoogleGenerativeAI({ apiKey: geminiKey }) : undefined;
  const groq = groqKey ? createGroq({ apiKey: groqKey }) : undefined;
  const routes: Array<ModelRoute & { languageModel: LanguageModel }> =
    getConfiguredModelRoutes(opts.scope).flatMap(route => {
      const languageModel = route.provider === 'gemini' ? google?.(route.model) : groq?.(route.model);
      return languageModel ? [{ ...route, languageModel }] : [];
    });
  return opts.capacity.generate(routes, ({ languageModel }, remainingMs) => generateText({
    model: languageModel, system: opts.system, prompt: opts.prompt, tools: opts.tools, ...(opts.answerOnly ? { toolChoice: 'none' as const } : {}),
    temperature: 0, maxRetries: 0,
    abortSignal: AbortSignal.timeout(Math.max(1, Math.min(opts.scope === 'prod' ? 10_000 : 45_000, remainingMs))),
  }), opts.deadline).then(({ route, result }) => ({
    route: { provider: route.provider, model: route.model },
    result,
  }));
}

export async function runLiveLlmStep(opts: {
  profile: UserProfileSummary;
  history: AgentMessage[];
  userMessage: string;
  toolObservations: Array<{ tool: string; isError: boolean; data: unknown }>;
  keyScope?: LlmKeyScope;
  clarificationAnswered?: boolean;
  conversational?: boolean;
  extra?: Parameters<typeof buildSystemPrompt>[3];
  /** Withhold the tools so the model has to answer from the results it already has. */
  answerOnly?: boolean;
  capacity?: ModelCapacity;
  deadline?: number;
}): Promise<ProviderStepDecision> {
  const scope = opts.keyScope ?? 'prod';
  const capacity = opts.capacity ?? (scope === 'prod' ? createProductionCapacity() : new ModelCapacity());
  const before = capacity.usage().reduce((n, line) => n + line.rejected429, 0);
  const start = capacity.attempts;
  const { route, result } = await generateLive({
    capacity, scope, deadline: opts.deadline,
    system: buildSystemPrompt(opts.profile, opts.clarificationAnswered, opts.conversational, opts.extra),
    prompt: formatConversationPrompt(opts.history, opts.userMessage, opts.toolObservations) + (opts.answerOnly
      ? '\nNo more lookups are possible in this turn. Answer the last USER message now, in words, from the results above and the conversation.' : ''),
    tools: buildAiSdkTools(),
    answerOnly: opts.answerOnly,
  });
  const first = result.toolCalls?.[0];
  return {
    provider: route.provider,
    model: route.model,
    inputTokens: result.usage?.inputTokens ?? 0,
    outputTokens: result.usage?.outputTokens ?? 0,
    llmCalls: capacity.attempts - start,
    rateLimit429Count: capacity.usage().reduce((n, line) => n + line.rejected429, 0) - before,
    ...(first
      ? { toolCall: { tool: first.toolName, args: (first.input ?? {}) as Record<string, unknown> } }
      : { reply: result.text?.trim() || 'How else can I help with your order?', ...(result.text?.trim() ? {} : { empty: true }) }),
  };
}
