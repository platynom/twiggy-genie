import '../src/lib/load-env';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { generateText, tool } from 'ai';
import { z } from 'zod';
import { getArgValue } from '../src/agent/eval-args';
import { findClosestModel, isLikelyGroqToolModel } from '../src/agent/llm-check';
import {
  getGeminiApiKey,
  getConfiguredModelRoutes,
  getGroqApiKey,
} from '../src/agent/llm-keys';

interface CheckOutcome {
  provider: string;
  configuredModel: string;
  ok: boolean;
  detail: string;
}

async function checkGemini(apiKey: string, configuredModel: string): Promise<CheckOutcome> {
  const modelId = encodeURIComponent(configuredModel);
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}`, {
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return { provider: 'gemini', configuredModel, ok: false, detail: `Model metadata HTTP ${res.status}` };
  const metadata = await res.json() as { supportedGenerationMethods?: string[] };
  if (!metadata.supportedGenerationMethods?.includes('generateContent')) {
    return { provider: 'gemini', configuredModel, ok: false, detail: 'Model metadata does not list generateContent.' };
  }

  const google = createGoogleGenerativeAI({ apiKey });
  const start = Date.now();
  const out = await generateText({
    model: google(configuredModel),
    prompt: 'Call ping_tool with value "ok".',
    tools: {
      ping_tool: tool({
        description: 'Health check ping tool.',
        inputSchema: z.object({ value: z.string() }),
      }),
    },
    temperature: 0,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(15_000),
  });
  const latencyMs = Date.now() - start;
  const called = out.toolCalls?.[0]?.toolName === 'ping_tool';
  return {
    provider: 'gemini',
    configuredModel,
    ok: called,
    detail: called
      ? `OK · tool_call=ping_tool · ${latencyMs}ms · tokens in=${out.usage?.inputTokens ?? 0} out=${out.usage?.outputTokens ?? 0}`
      : `Model responded without calling ping_tool (${latencyMs}ms).`,
  };
}

async function checkGroq(apiKey: string, configuredModel: string): Promise<CheckOutcome> {
  const res = await fetch('https://api.groq.com/openai/v1/models', {
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) {
    return {
      provider: 'groq',
      configuredModel,
      ok: false,
      detail: `Model list API failed (HTTP ${res.status})`,
    };
  }
  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  const available = (data.data ?? [])
    .map((m) => m.id ?? '')
    .filter(Boolean);

  if (!available.includes(configuredModel)) {
    const closest = findClosestModel(configuredModel, available.filter(isLikelyGroqToolModel));
    return {
      provider: 'groq',
      configuredModel,
      ok: false,
      detail: `Configured model "${configuredModel}" not found. Closest tool-capable available: "${closest ?? 'none'}" (${available.length} candidates).`,
    };
  }

  const groq = createGroq({ apiKey });
  const start = Date.now();
  const out = await generateText({
    model: groq(configuredModel),
    prompt: 'Call ping_tool with value "ok".',
    tools: {
      ping_tool: tool({
        description: 'Health check ping tool.',
        inputSchema: z.object({ value: z.string() }),
      }),
    },
    temperature: 0,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(15_000),
  });
  const latencyMs = Date.now() - start;
  const called = out.toolCalls?.[0]?.toolName === 'ping_tool';
  return {
    provider: 'groq',
    configuredModel,
    ok: called,
    detail: called
      ? `OK · tool_call=ping_tool · ${latencyMs}ms · tokens in=${out.usage?.inputTokens ?? 0} out=${out.usage?.outputTokens ?? 0}`
      : `Model responded without calling ping_tool (${latencyMs}ms).`,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const filter = getArgValue(args, '--scope');
  const modelFilter = getArgValue(args, '--model');
  const requested = (flag: string) => args.some(arg => arg === flag || arg.startsWith(`${flag}=`));
  if (requested('--scope') && !filter) throw new Error('Expected --scope prod or --scope eval.');
  if (requested('--model') && (!modelFilter?.trim() || modelFilter.startsWith('--'))) {
    throw new Error('Expected a model ID after --model.');
  }
  if (filter && filter !== 'prod' && filter !== 'eval') throw new Error('Expected --scope prod or --scope eval.');
  if (modelFilter && !filter) throw new Error('--model requires an explicit --scope.');
  const results: CheckOutcome[] = [];
  const check = async (provider: string, model: string, probe: () => Promise<CheckOutcome>) => {
    try {
      results.push({ ...await probe(), provider });
    } catch (err) {
      const status = (err as { statusCode?: number } | null)?.statusCode;
      results.push({ provider, configuredModel: model, ok: false,
        detail: typeof status === 'number' ? `Probe failed (HTTP ${status})` : 'Probe failed or timed out.' });
    }
  };
  for (const scope of ['prod', 'eval'] as const) {
    if (filter && filter !== scope) continue;
    for (const route of getConfiguredModelRoutes(scope)) {
      if (modelFilter && modelFilter !== route.model) continue;
      const key = route.provider === 'gemini' ? getGeminiApiKey(scope) : getGroqApiKey(scope);
      if (!key) continue;
      const probe = route.provider === 'gemini' ? checkGemini : checkGroq;
      await check(`${route.provider} (${scope})`, route.model, () => probe(key, route.model));
    }
  }
  if (!results.length) {
    console.log('No configured models for the requested scope.');
    process.exitCode = 1;
    return;
  }

  console.log('\n| Provider | Model | Status | Detail |');
  console.log('| --- | --- | --- | --- |');
  for (const r of results) {
    console.log(`| ${r.provider} | ${r.configuredModel} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.detail} |`);
  }

  if (results.some((r) => !r.ok)) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[check:llm error] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
