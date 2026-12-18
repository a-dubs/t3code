import type { ThreadUsageCost, UsageCategoryCost, UsageTokenTotals } from "@t3tools/contracts";
import {
  EMPTY_TOTALS,
  type UsageRecord,
  type ProviderUsageReader,
} from "@t3tools/provider-core/server/usage";
import type { Mutable } from "effect/Types";

import type { ProjectionTurnUsage } from "../orchestration-v2/ProjectionStore.ts";
import { addTokenTotals, applyModelAlias } from "./usageAggregation.ts";
import {
  addCategoryCost,
  costByCategory,
  ratesAt,
  recordRate,
  sumCategories,
  type RateTable,
} from "./usagePricing.ts";

interface ThreadCostPricing {
  readonly requests?: ReadonlyMap<string, ReadonlyMap<string, readonly UsageRecord[]>>;
  readonly rates: RateTable;
  readonly priceOverrides: RateTable;
  readonly modelAliases: ReadonlyMap<string, string>;
  readonly usageByDriver: ReadonlyMap<
    string,
    Pick<ProviderUsageReader<unknown, never>, "provider" | "turnModel" | "rateModel">
  >;
  readonly rateModel?: (provider: string, model: string) => string | undefined;
}

function* billableTurns(pricing: ThreadCostPricing, turns: readonly ProjectionTurnUsage[]) {
  for (const turn of turns) {
    const requests =
      turn.driver === "codex" && turn.sessionId && turn.nativeTurnId
        ? pricing.requests?.get(turn.sessionId)?.get(turn.nativeTurnId)
        : undefined;
    const usage = turn.turnTokenUsage;
    if (requests?.length && !usage?.localCommand) {
      const sum = { ...EMPTY_TOTALS };
      for (const request of requests) addTokenTotals(sum, request.totals);
      // Request ledgers can include compactions missing from snapshots. Never replace a fuller projection with a partial log.
      if (
        sum.uncachedInputTokens + sum.cachedInputTokens + sum.cacheCreationTokens >=
          (usage?.inputTokens ?? 0) &&
        sum.cachedInputTokens >= (usage?.cachedInputTokens ?? 0) &&
        sum.outputTokens >= (usage?.outputTokens ?? 0)
      ) {
        for (const request of requests) yield { turn, request };
        continue;
      }
    }
    yield { turn, request: undefined };
  }
}

export function priceThreadTurns(
  pricing: ThreadCostPricing,
  turns: ReadonlyArray<ProjectionTurnUsage>,
): ThreadUsageCost {
  const totals: Mutable<UsageTokenTotals> = { ...EMPTY_TOTALS };
  let categoryCostUsd: UsageCategoryCost | null = null;
  let estimated = false;
  let turnsWithoutUsage = 0;
  let unpricedTokens = 0;
  const unpricedModels = new Set<string>();

  function resolvePrice(driver: string | null, model: string) {
    const reader = driver === null ? undefined : pricing.usageByDriver.get(driver);
    const identity = reader?.turnModel?.(model) ?? { model };
    const rateModel = identity.rateModel ?? reader?.rateModel?.(identity.model);
    const record = applyModelAlias(
      {
        provider: reader?.provider ?? "unknown",
        model: identity.model,
        ...(rateModel === undefined ? {} : { rateModel }),
      },
      pricing,
    );
    const rate =
      pricing.priceOverrides.get(record.model.trim()) ?? recordRate(pricing.rates, record);
    return { driver, model, name: record.model, rate };
  }
  let last: ReturnType<typeof resolvePrice> | undefined;

  for (const { turn, request } of billableTurns(pricing, turns)) {
    if (request) {
      if (turn.turnTokenUsage?.usageStatus === "partial") estimated = true;
      const { totals: tokens, model, speed } = request;
      addTokenTotals(totals, tokens);
      if (last?.model !== model || last.driver !== turn.driver)
        last = resolvePrice(turn.driver, model);
      if (last.rate === null) {
        unpricedTokens +=
          tokens.uncachedInputTokens +
          tokens.cachedInputTokens +
          tokens.cacheCreationTokens +
          tokens.outputTokens;
        unpricedModels.add(last.name);
      } else {
        categoryCostUsd = addCategoryCost(
          categoryCostUsd,
          costByCategory(request, ratesAt(last.rate, speed, tokens)),
        );
      }
      continue;
    }
    const usage = turn.turnTokenUsage;
    if (usage?.localCommand === true) continue;
    if (
      usage === null ||
      usage.usageStatus === "unavailable" ||
      (usage.inputTokens === undefined &&
        usage.outputTokens === undefined &&
        usage.cachedInputTokens === undefined &&
        usage.cacheCreationTokens === undefined &&
        usage.reasoningTokens === undefined)
    ) {
      if (turn.status !== "running" && turn.status !== "pending") turnsWithoutUsage += 1;
      continue;
    }
    // Partial reports can retain the subsets even when the parent counters are missing.
    const inputTokens =
      usage.inputTokens ?? (usage.cachedInputTokens ?? 0) + (usage.cacheCreationTokens ?? 0);
    const outputTokens = usage.outputTokens ?? usage.reasoningTokens ?? 0;
    if (usage.usageStatus === "partial") estimated = true;
    if (inputTokens === 0 && outputTokens === 0) continue;
    // Input already includes cache reads and writes; output includes reasoning.
    const cachedInputTokens = Math.min(usage.cachedInputTokens ?? 0, inputTokens);
    const cacheCreationTokens = Math.min(
      usage.cacheCreationTokens ?? 0,
      inputTokens - cachedInputTokens,
    );
    const turnTotals: UsageTokenTotals = {
      uncachedInputTokens: inputTokens - cachedInputTokens - cacheCreationTokens,
      cachedInputTokens,
      cacheCreationTokens,
      outputTokens,
      reasoningTokens: Math.min(usage.reasoningTokens ?? 0, outputTokens),
    };
    addTokenTotals(totals, turnTotals);

    const reported = usage.models ?? [];
    // Tokens of a turn that ran several models are not split by model, so its price is a guess.
    if (reported.length > 1) estimated = true;
    const named =
      turn.model !== null && reported.includes(turn.model)
        ? turn.model
        : (reported[0] ?? turn.model);
    if (named === null) estimated = true;
    const model = named ?? turn.fallbackModel;
    if (model === null) {
      unpricedTokens += inputTokens + outputTokens;
      continue;
    }
    if (last?.model !== model || last.driver !== turn.driver) {
      last = resolvePrice(turn.driver, model);
    }
    const { rate } = last;
    if (rate === null) {
      unpricedTokens += inputTokens + outputTokens;
      unpricedModels.add(last.name);
      continue;
    }
    // Usage is summed per turn, so a context tier would price every request in it at the tier's
    // rate; and the 1-hour cache split is not recorded. Both leave the price a little low.
    if (
      rate.contextTiers.some((tier) => inputTokens > tier.thresholdTokens) ||
      (cacheCreationTokens > 0 &&
        rate.cacheCreation1hCostPerToken !== rate.cacheCreationCostPerToken)
    ) {
      estimated = true;
    }
    categoryCostUsd = addCategoryCost(
      categoryCostUsd,
      costByCategory({ totals: turnTotals }, rate),
    );
  }

  return {
    totals,
    costUsd: categoryCostUsd === null ? null : sumCategories(categoryCostUsd),
    categoryCostUsd: unpricedTokens > 0 ? null : categoryCostUsd,
    estimated: estimated || turnsWithoutUsage > 0 || unpricedTokens > 0,
    unpricedTokens,
    unpricedModels: [...unpricedModels],
    turnsWithoutUsage,
  };
}
