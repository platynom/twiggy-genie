import { isDailyQuotaError, isRateLimitError, retryDelayMs, sleep } from './retry';

export interface ModelRoute {
  provider: 'gemini' | 'groq';
  model: string;
}

export interface ModelUsage extends ModelRoute {
  attempts: number;
  successes: number;
  rejected429: number;
  otherFailures: number;
  retries: number;
  fallbackAttempts: number;
  inputTokens: number;
  outputTokens: number;
}

export class ModelCapacityError extends Error {}

interface Generation {
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface ModelCooldown {
  until: number;
  rateLimited: boolean;
}

interface CapacityOptions {
  maxAttempts?: number;
  minSpacingMs?: number;
  maxRetryWaitMs?: number;
  cooldowns?: Map<string, ModelCooldown>;
}

/** One ledger per evaluation run or production turn. Lane IDs contain no credentials. */
export class ModelCapacity {
  private readonly lines = new Map<string, ModelUsage>();
  private readonly lastStart = new Map<string, number>();
  private readonly cooldowns: Map<string, ModelCooldown>;
  attempts = 0;

  constructor(private readonly options: CapacityOptions = {}) {
    this.cooldowns = options.cooldowns ?? new Map();
  }

  usage(): ModelUsage[] {
    return Array.from(this.lines.values(), line => ({ ...line }));
  }

  async generate<T extends Generation, R extends ModelRoute>(
    routes: R[],
    call: (route: R, remainingMs: number) => Promise<T>,
    deadline = Number.POSITIVE_INFINITY,
  ): Promise<{ route: R; result: T }> {
    const retryWait = this.options.maxRetryWaitMs ?? 0;
    const failedThisGeneration = new Set<string>();
    const transient = new Set<string>();
    let failure = 'NO_LIVE_LLM_KEY';
    for (let round = 0; round < (retryWait > 0 ? 2 : 1); round++) {
      let soonest = Number.POSITIVE_INFINITY;
      for (const [index, route] of routes.entries()) {
        const id = route.provider + '/' + route.model;
        if (round > 0 && !transient.has(id)) continue;
        const now = Date.now();
        if (now >= deadline) throw new ModelCapacityError('MODEL_DEADLINE');
        if (this.attempts >= (this.options.maxAttempts ?? Infinity)) {
          throw new ModelCapacityError('MAX_MODEL_REQUESTS');
        }
        const cooldown = this.cooldowns.get(id);
        const retryAt = cooldown?.until ?? 0;
        if (retryAt > now) {
          if (round === 0 && cooldown?.rateLimited && retryAt - now <= retryWait) {
            transient.add(id);
            soonest = Math.min(soonest, retryAt);
          }
          if (failure === 'NO_LIVE_LLM_KEY') failure = cooldown?.rateLimited ? '429 MODEL_COOLDOWN' : 'MODEL_UNAVAILABLE';
          continue;
        }
        const spacing = (this.lastStart.get(id) ?? 0) + (this.options.minSpacingMs ?? 0) - now;
        if (spacing > 0) {
          if (now + spacing >= deadline) throw new ModelCapacityError('MODEL_DEADLINE');
          await sleep(spacing);
        }
        if (this.attempts >= (this.options.maxAttempts ?? Infinity)) {
          throw new ModelCapacityError('MAX_MODEL_REQUESTS');
        }
        if (Date.now() >= deadline) throw new ModelCapacityError('MODEL_DEADLINE');
        const usage = this.lines.get(id) ?? {
          provider: route.provider, model: route.model, attempts: 0, successes: 0,
          rejected429: 0, otherFailures: 0, retries: 0, fallbackAttempts: 0, inputTokens: 0, outputTokens: 0,
        };
        this.lines.set(id, usage);
        this.attempts += 1;
        usage.attempts += 1;
        if (index > 0) usage.fallbackAttempts += 1;
        if (failedThisGeneration.has(id)) usage.retries += 1;
        this.lastStart.set(id, Date.now());

        try {
          const result = await call(route, deadline - Date.now());
          usage.successes += 1;
          usage.inputTokens += result.usage?.inputTokens ?? 0;
          usage.outputTokens += result.usage?.outputTokens ?? 0;
          return { route, result };
        } catch (err) {
          // Provider error payloads can contain sensitive request details. Report only codes.
          failedThisGeneration.add(id);
          if (isRateLimitError(err)) {
            usage.rejected429 += 1;
            const daily = isDailyQuotaError(err);
            const supplied = retryDelayMs(err);
            const until = Date.now() + (daily
              ? Math.max(15 * 60_000, supplied ?? 0)
              : Math.max(5_000, supplied ?? 60_000));
            this.cooldowns.set(id, { until, rateLimited: true });
            if (!daily) {
              transient.add(id);
              soonest = Math.min(soonest, until);
            }
            failure = daily ? '429 MODEL_DAILY_QUOTA' : '429 MODEL_RATE_LIMIT';
          } else {
            usage.otherFailures += 1;
            this.cooldowns.set(id, { until: Date.now() + 30_000, rateLimited: false });
            failure = 'MODEL_UNAVAILABLE';
          }
        }
      }
      if (this.attempts >= (this.options.maxAttempts ?? Infinity)) throw new ModelCapacityError('MAX_MODEL_REQUESTS');
      const wait = Math.max(0, soonest - Date.now());
      if (round > 0 || transient.size === 0 || !Number.isFinite(wait) || wait > retryWait || soonest >= deadline) break;
      await sleep(wait);
    }
    throw new ModelCapacityError(failure);
  }
}

export function createEvalCapacity(maxAttempts: number): ModelCapacity {
  const rpm = Number(process.env.EVAL_MODEL_RPM ?? '12');
  if (!Number.isInteger(rpm) || rpm < 1) throw new Error('EVAL_MODEL_RPM must be a positive integer.');
  return new ModelCapacity({ maxAttempts, minSpacingMs: Math.ceil(60_000 / rpm), maxRetryWaitMs: 60_000 });
}
