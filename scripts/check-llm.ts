import '../src/lib/load-env';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { generateText, tool } from 'ai';
import { z } from 'zod';
import { findClosestModel, isLikelyGroqToolModel } from '../src/agent/llm-check';
import {
  getGeminiModel,
  getGroqModel,
} from '../src/agent/providers';

interface CheckOutcome {
  provider: string;
  configuredModel: string;
  ok: boolean;
  detail: string;
}

async function checkGemini(apiKey: string, configuredModel: string): Promise<CheckOutcome> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
  );
  if (!res.ok) {
    return {
      provider: 'gemini',
      configuredModel,
      ok: false,
      detail: `Model list API failed (HTTP ${res.status}): ${await res.text()}`,
    };
  }
  const data = (await res.json()) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  };
  const available = (data.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => (m.name ?? '').replace(/^models\//, ''))
    .filter((n) => n.startsWith('gemini'));

  if (!available.includes(configuredModel)) {
    const closest = findClosestModel(configuredModel, available);
    return {
      provider: 'gemini',
      configuredModel,
      ok: false,
      detail: `Configured model "${configuredModel}" not found. Closest available: "${closest ?? 'none'}" (${available.length} models listed).`,
    };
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
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) {
    return {
      provider: 'groq',
      configuredModel,
      ok: false,
      detail: `Model list API failed (HTTP ${res.status}): ${await res.text()}`,
    };
  }
  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  const available = (data.data ?? [])
    .map((m) => m.id ?? '')
    .filter((id) => id && isLikelyGroqToolModel(id));

  if (!available.includes(configuredModel)) {
    const closest = findClosestModel(configuredModel, available);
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
  const geminiProd = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || undefined;
  const geminiEval = process.env.GEMINI_API_KEY_EVAL?.trim() || undefined;
  const groqProd = process.env.GROQ_API_KEY?.trim() || undefined;
  const groqEval = process.env.GROQ_API_KEY_EVAL?.trim() || undefined;

  if (!geminiProd && !geminiEval && !groqProd && !groqEval) {
    console.log(
      '[check:llm] No LLM API keys configured (GEMINI_API_KEY[_EVAL] / GROQ_API_KEY[_EVAL] absent). ' +
        `Configured defaults: GEMINI_MODEL=${getGeminiModel()}, GROQ_MODEL=${getGroqModel()}. ` +
        'Add keys to .env.local and re-run `npm run check:llm` to verify live tool calling.',
    );
    return;
  }

  const results: CheckOutcome[] = [];
  if (geminiProd) {
    const r = await checkGemini(geminiProd, getGeminiModel());
    results.push({ ...r, provider: 'gemini (prod)' });
  }
  if (geminiEval) {
    const r = await checkGemini(geminiEval, getGeminiModel());
    results.push({ ...r, provider: 'gemini (eval)' });
  } else if (geminiProd) {
    console.warn(
      '[check:llm] Note: GEMINI_API_KEY_EVAL is not set. Use a separate key from a DIFFERENT Google Cloud project for evals so evals never drain live-site quota.',
    );
  }
  if (groqProd) {
    const r = await checkGroq(groqProd, getGroqModel());
    results.push({ ...r, provider: 'groq (prod)' });
  }
  if (groqEval) {
    const r = await checkGroq(groqEval, getGroqModel());
    results.push({ ...r, provider: 'groq (eval)' });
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
