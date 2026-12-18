import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { formatCount, formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useGT } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useThreadUsageCost } from "./useThreadUsageCost";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow } from "./ThreadDetailsUsage";

export function ThreadDetailsTokens({
  environmentId,
  threadId,
  sidebar = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly sidebar?: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const cost = useThreadUsageCost({ environmentId, threadId }, "thread");
  if (cost === null) return null;
  const { totals, categoryCostUsd: category } = cost;
  const input = totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;
  const total = input + totals.outputTokens;
  if (total === 0 && cost.turnsWithoutUsage === 0) return null;

  const price = (usd: number) =>
    usd > 0 && usd < 0.01 ? `<${formatUsd(0.01, locale)}` : formatUsd(usd, locale);
  const costText =
    cost.costUsd === null ? "" : ` · ${cost.estimated ? "~" : ""}${price(cost.costUsd)}`;
  const tokens = total > 0 ? formatTokens(total, locale) : gt`Unavailable`;

  const parts = cost.subagentCount
    ? [
        { label: gt`Parent`, value: cost.directCostUsd },
        { label: gt`Subagents` + ` (${cost.subagentCount})`, value: cost.delegatedCostUsd },
      ]
    : [];
  const summary = (
    <span className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-1 text-xs tabular-nums">
      <span className="font-medium text-foreground">{gt`Thread cost`}</span>
      <span className="text-right text-sm font-semibold text-foreground">
        {cost.costUsd === null
          ? gt`Unavailable`
          : `${cost.estimated ? "~" : ""}${price(cost.costUsd)}`}
      </span>
      {parts.map(({ label, value }) => (
        <span key={label} className="contents">
          <span className="ps-2 text-muted-foreground">{label}</span>
          <span className="text-right text-foreground">
            {value == null ? gt`Unknown` : price(value)}
          </span>
        </span>
      ))}
    </span>
  );
  if (sidebar) return <div className="border-t border-border/60 pt-1.5">{summary}</div>;
  const lines = (
    [
      [gt`Uncached input`, totals.uncachedInputTokens, category?.input],
      [gt`Cache read`, totals.cachedInputTokens, category?.cacheRead],
      [gt`Cache write`, totals.cacheCreationTokens, category?.cacheWrite],
      [gt({ context: "output tokens" })`Output`, totals.outputTokens, category?.output],
    ] as const
  )
    .filter(([, count]) => count > 0)
    .map(([label, count, usd]) => ({
      label,
      count: formatCount(count, locale),
      amount: usd === undefined ? "" : price(usd),
    }));
  const notes: string[] = [gt`Estimated API cost`];

  if (totals.reasoningTokens > 0) {
    notes.push(
      gt`Output includes ${{ count: formatCount(totals.reasoningTokens, locale) }} thinking tokens`,
    );
  }
  if (input > 0) {
    notes.push(
      gt`Cache hit: ${{ percent: formatPercent(totals.cachedInputTokens / input, undefined, locale) }}`,
    );
  }
  if (cost.unpricedTokens > 0) {
    const unpriced = gt`${{ count: formatCount(cost.unpricedTokens, locale) }} tokens`;
    const models = cost.unpricedModels.length
      ? `${unpriced} (${cost.unpricedModels.join(", ")})`
      : unpriced;
    notes.push(gt`Unpriced: ${{ models }}`);
  }
  if (cost.turnsWithoutUsage > 0) {
    notes.push(gt`Turns without usage: ${{ count: formatCount(cost.turnsWithoutUsage, locale) }}`);
  }

  return (
    <ThreadDetailsSection
      headingId="thread-details-tokens-heading"
      title={gt`Thread cost`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label={gt`Thread cost`}
          fill={null}
          tone={null}
          value={
            cost.costUsd === null ? tokens : `${cost.estimated ? "~" : ""}${price(cost.costUsd)}`
          }
          ariaValue={`${total > 0 ? formatCount(total, locale) : tokens}${costText}`}
          description={[
            ...lines.map(({ label, count, amount }) => `${label}: ${count} ${amount}`.trimEnd()),
            ...parts.map(
              ({ label, value }) => `${label}: ${value == null ? gt`Unknown` : price(value)}`,
            ),
            ...notes,
          ]}
          tooltip={
            <span className="flex w-72 max-w-full flex-col gap-2 p-1 text-xs leading-relaxed">
              {summary}
              <span className="grid grid-cols-[1fr_auto_auto] items-baseline gap-x-3 gap-y-1 border-y border-border/70 py-2 tabular-nums">
                <span className="font-medium">{gt`Tokens`}</span>
                <span className="text-end font-medium">
                  {total > 0 ? formatCount(total, locale) : tokens}
                </span>
                <span className="text-end font-medium">{gt`Cost`}</span>
                {lines.map(({ label, count, amount }) => (
                  <span key={label} className="contents">
                    <span className="text-muted-foreground">{label}</span>
                    <span className="text-end">{count}</span>
                    <span className="text-end">{amount}</span>
                  </span>
                ))}
              </span>
              <span className="grid gap-0.5 text-2xs">
                {notes.map((note) => (
                  <span key={note} className="text-muted-foreground">
                    {note}
                  </span>
                ))}
              </span>
            </span>
          }
        />
      </div>
    </ThreadDetailsSection>
  );
}
