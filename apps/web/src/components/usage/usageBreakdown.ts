import type { UsageTokenTotals } from "@t3tools/contracts";
import {
  isModelCostUnknown,
  type CategoryCost,
  type ModelTotals,
  type SpeedCost,
  type TaskTotals,
} from "@t3tools/shared/usageMerge";
import { formatDateTimeShort, formatHourShort } from "@t3tools/shared/usageFormat";

import { msg } from "gt-react";

import type { ShareSegment } from "./UsageShareBar";

export function rankRootTasks(tasks: readonly TaskTotals[], metric: "cost" | "tokens") {
  const groups = new Map<
    string,
    {
      entry: TaskTotals;
      direct: TaskTotals | undefined;
      delegated: { costUsd: number; records: number; unpricedRecords: number };
      children: TaskTotals[];
    }
  >();
  for (const row of tasks) {
    const root = row.task?.rootThread;
    const key = JSON.stringify([row.environmentId, root?.threadId ?? row.task?.threadId ?? null]);
    const group = groups.get(key);
    const identity = root && row.task ? { ...row.task, ...root } : row.task;
    const children = group?.children ?? [];
    const delegated = group?.delegated ?? { costUsd: 0, records: 0, unpricedRecords: 0 };
    if (root) {
      children.push(row);
      delegated.costUsd += row.costUsd;
      delegated.records += row.records;
      delegated.unpricedRecords += row.unpricedRecords;
    }
    groups.set(key, {
      children,
      delegated,
      direct: root ? group?.direct : row,
      entry: {
        ...row,
        task: root ? (group?.entry.task ?? identity) : identity,
        records: (group?.entry.records ?? 0) + row.records,
        unpricedRecords: (group?.entry.unpricedRecords ?? 0) + row.unpricedRecords,
        costUsd: (group?.entry.costUsd ?? 0) + row.costUsd,
        totalTokens: (group?.entry.totalTokens ?? 0) + row.totalTokens,
      },
    });
  }
  for (const group of groups.values()) {
    group.children.sort((a, b) =>
      metric === "cost" ? b.costUsd - a.costUsd : b.totalTokens - a.totalTokens,
    );
  }
  return [...groups.entries()].toSorted(([, a], [, b]) =>
    metric === "cost"
      ? b.entry.costUsd - a.entry.costUsd
      : b.entry.totalTokens - a.entry.totalTokens,
  );
}

export function tasksByProject(tasks: readonly TaskTotals[], metric: "cost" | "tokens") {
  const groups = new Map<
    string,
    {
      key: string;
      projectTitle: string | null;
      environmentLabel: string;
      costUsd: number;
      totalTokens: number;
      records: number;
      unpricedRecords: number;
      tasks: TaskTotals[];
    }
  >();
  const value = (entry: { costUsd: number; totalTokens: number }) =>
    metric === "cost" ? entry.costUsd : entry.totalTokens;
  for (const task of tasks) {
    const key = JSON.stringify([task.environmentId, task.task?.projectId ?? null]);
    const group = groups.get(key) ?? {
      key,
      projectTitle: task.task?.projectTitle ?? null,
      environmentLabel: task.environmentLabel,
      costUsd: 0,
      totalTokens: 0,
      records: 0,
      unpricedRecords: 0,
      tasks: [],
    };
    group.costUsd += task.costUsd;
    group.totalTokens += task.totalTokens;
    group.records += task.records;
    group.unpricedRecords += task.unpricedRecords;
    group.tasks.push(task);
    groups.set(key, group);
  }
  for (const group of groups.values())
    group.tasks.sort(
      (left, right) =>
        value(right) - value(left) ||
        (left.task?.threadId ?? "").localeCompare(right.task?.threadId ?? ""),
    );
  return [...groups.values()].sort((left, right) => value(right) - value(left));
}

// A 24-hour window across spring-forward opens and closes on the same wall hour; date those two rows.
export function breakdownHourLabel(
  hourStart: string,
  hours: readonly string[],
  timeZone: string,
  hour12: boolean,
  locale?: string,
) {
  const label = (hour: string) => formatHourShort(hour, timeZone, hour12, locale);
  const first = hours[0];
  const last = hours.at(-1);
  const endsCollide =
    first !== undefined && last !== undefined && first !== last && label(first) === label(last);
  return endsCollide && (hourStart === first || hourStart === last)
    ? formatDateTimeShort(hourStart, timeZone, hour12, locale)
    : label(hourStart);
}

export function sortModelsByTokens(models: readonly ModelTotals[]) {
  return models.toSorted(
    (left, right) => right.totalTokens - left.totalTokens || right.costUsd - left.costUsd,
  );
}

/** Unknown cost yields null cost share; unpriced models still have token shares. */
export function modelShare(model: ModelTotals, metric: "cost" | "tokens"): number | null {
  if (metric === "tokens") return model.tokenShare;
  return isModelCostUnknown(model) ? null : model.costShare;
}

/** Returns null without input; cache writes count as misses because input was fully processed. */
export function cacheHitRate({ tokens }: ModelTotals): number | null {
  const input = tokens.uncachedInputTokens + tokens.cachedInputTokens + tokens.cacheCreationTokens;
  return input === 0 ? null : tokens.cachedInputTokens / input;
}

/** Effective USD per million priced tokens, or `null` when none were priced. */
export function costPerMillionTokens(model: ModelTotals): number | null {
  const pricedTokens = model.totalTokens - model.unpricedTokens;
  return pricedTokens <= 0 || isModelCostUnknown(model)
    ? null
    : (model.costUsd / pricedTokens) * 1_000_000;
}

const ink = (percent: number) =>
  `color-mix(in oklab, var(--foreground) ${percent}%, var(--background))`;

const TYPE_COLORS = {
  input: ink(60),
  cacheRead: ink(30),
  cacheWrite: ink(72),
  output: ink(100),
  other: ink(44),
};

export function costTypeSegments(cost: CategoryCost): readonly ShareSegment[] {
  return [
    {
      label: msg({ context: "input tokens" })`Input`,
      value: cost.input,
      color: TYPE_COLORS.input,
    },
    { label: msg("Cache read"), value: cost.cacheRead, color: TYPE_COLORS.cacheRead },
    { label: msg("Cache write"), value: cost.cacheWrite, color: TYPE_COLORS.cacheWrite },
    { label: msg("Output"), value: cost.output, color: TYPE_COLORS.output },
    {
      label: msg("Other"),
      value: cost.unsplit >= 0.005 ? cost.unsplit : 0,
      color: TYPE_COLORS.other,
    },
  ];
}

export function tokenTypeSegments(
  tokens: Omit<UsageTokenTotals, "reasoningTokens">,
): readonly ShareSegment[] {
  return [
    {
      label: msg({ context: "input tokens" })`Input`,
      value: tokens.uncachedInputTokens,
      color: TYPE_COLORS.input,
    },
    { label: msg("Cache read"), value: tokens.cachedInputTokens, color: TYPE_COLORS.cacheRead },
    { label: msg("Cache write"), value: tokens.cacheCreationTokens, color: TYPE_COLORS.cacheWrite },
    { label: msg("Output"), value: tokens.outputTokens, color: TYPE_COLORS.output },
  ];
}

export function speedCostSegments(cost: SpeedCost): readonly ShareSegment[] {
  return [
    { label: msg("Standard"), value: cost.standard, color: ink(34) },
    { label: msg("Fast"), value: cost.fast, color: ink(66) },
    { label: msg("Ultrafast"), value: cost.ultrafast, color: ink(100) },
  ];
}
