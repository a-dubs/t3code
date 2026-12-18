import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import type { ModelTotals, TaskTotals } from "@t3tools/shared/usageMerge";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { ChevronRightIcon, FolderIcon } from "lucide-react";
import { T, useGT, useLocale } from "gt-react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { ProjectFavicon } from "../ProjectFavicon";
import { useProject } from "../../state/entities";
import { mergeAnsweredUsage, type EnvironmentUsageStatus } from "../../state/usage";
import { rankRootTasks, tasksByProject } from "./usageBreakdown";
import { PROVIDER_PRESENTATION } from "./usageProviders";

function modelKey(model: Pick<ModelTotals, "provider" | "model">) {
  return JSON.stringify([model.provider, model.model]);
}

function UsageProjectIcon({ entry }: { readonly entry: TaskTotals }) {
  const project = useProject(
    entry.task === null ? null : scopeProjectRef(entry.environmentId, entry.task.projectId),
  );
  return project ? (
    <ProjectFavicon project={project} className="size-4" defer />
  ) : (
    <FolderIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  );
}

type FilterOption = { key: string; label: string };

function UsageFilter({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: FilterOption;
  readonly options: readonly FilterOption[];
  readonly onChange: (option: FilterOption) => void;
}) {
  const selected = options.find((option) => option.key === value.key);
  const items = selected ? options : [...options, value];
  return (
    <div className="flex min-w-0 items-center gap-2 text-sm">
      {label}
      <Select
        value={value.key}
        onValueChange={(key) => {
          const option = items.find((item) => item.key === key);
          if (option) onChange(option);
        }}
      >
        <SelectTrigger aria-label={label} size="sm" className="w-auto min-w-0">
          <SelectValue>{(selected ?? value).label}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="start" alignItemWithTrigger={false}>
          {items.map((item) => (
            <SelectItem key={item.key} value={item.key}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

function useTaskCost() {
  const locale = useLocale();
  const gt = useGT();
  return (entry: { records: number; unpricedRecords: number; costUsd: number }) =>
    entry.records > 0 && entry.unpricedRecords >= entry.records
      ? gt`Unknown`
      : entry.unpricedRecords > 0
        ? gt`At least ${{ cost: formatUsd(entry.costUsd, locale) }}`
        : formatUsd(entry.costUsd, locale);
}

function TaskRows({
  tasks,
  metric,
  nested = false,
}: {
  readonly tasks: readonly TaskTotals[];
  readonly metric: "tokens" | "cost";
  readonly nested?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const grid =
    "grid grid-cols-[minmax(0,1fr)_5rem_3.5rem] items-center gap-2 border-b border-border/50 px-2 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_7rem_5rem] sm:gap-3";
  const cost = useTaskCost();
  const title = ({ task, environmentId }: TaskTotals, isSubagent = false) =>
    task ? (
      <Link
        preload={false}
        title={isSubagent ? task.title : undefined}
        to="/$environmentId/$threadId"
        params={{ environmentId, threadId: task.threadId }}
        className="block truncate hover:underline"
      >
        {(isSubagent ? formatSubagentDisplayTitle(task.title) : task.title) || gt`Untitled task`}
      </Link>
    ) : (
      gt`Unattributed`
    );
  const amounts = (row: TaskTotals) => (
    <>
      <span className="text-right tabular-nums">{cost(row)}</span>
      <span className="text-right tabular-nums">{formatTokens(row.totalTokens, locale)}</span>
    </>
  );
  return (
    <div className={nested ? "ps-5" : undefined}>
      {rankRootTasks(tasks, metric).map(([key, { entry, children, direct, delegated }]) =>
        children.length === 0 ? (
          <div key={key} className={grid}>
            <div className="min-w-0 ps-5">{title(entry)}</div>
            {amounts(entry)}
          </div>
        ) : (
          <Collapsible key={key}>
            <div className={grid}>
              <div className="flex min-w-0 items-center gap-1">
                <CollapsibleTrigger
                  aria-label={gt`Delegated usage`}
                  className="group shrink-0 cursor-pointer py-1"
                >
                  <ChevronRightIcon className="size-4 group-data-panel-open:rotate-90" />
                </CollapsibleTrigger>
                <div className="min-w-0">
                  {title(entry)}
                  <CollapsibleTrigger className="block cursor-pointer text-left text-xs text-muted-foreground tabular-nums hover:text-foreground">
                    {gt`Parent`} {direct ? cost(direct) : formatUsd(0, locale)} · {gt`Subagents`} (
                    {children.length}) {cost(delegated)}
                  </CollapsibleTrigger>
                </div>
              </div>
              {amounts(entry)}
            </div>
            <CollapsiblePanel animate={false}>
              {children.map((child) => (
                <div key={child.task?.threadId} className={grid}>
                  <div className="min-w-0 ps-10 text-muted-foreground">{title(child, true)}</div>
                  {amounts(child)}
                </div>
              ))}
            </CollapsiblePanel>
          </Collapsible>
        ),
      )}
    </div>
  );
}

export function UsageTasks({
  tasks,
  models,
  environments,
  grouping,
  metric,
  pending,
  unsupported,
}: {
  readonly tasks: readonly TaskTotals[];
  readonly models: readonly ModelTotals[];
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly grouping: "threads" | "projects";
  readonly metric: "cost" | "tokens";
  readonly pending: boolean;
  readonly unsupported: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [modelFilter, setModelFilter] = useState({ key: "", label: "" });
  const [effort, setEffort] = useState("");
  const modelOptions = new Map(models.map((model) => [modelKey(model), model]));
  const selectedModel = modelOptions.get(modelFilter.key);
  const levels = new Set(
    models
      .filter((model) => modelKey(model) === modelFilter.key)
      .map((model) => model.reasoningEffort ?? "unknown"),
  );
  if (effort) levels.add(effort);
  const modelTasks =
    modelFilter.key === ""
      ? tasks
      : selectedModel === undefined
        ? []
        : mergeAnsweredUsage(
            environments,
            (bucket) =>
              bucket.provider === selectedModel.provider &&
              bucket.model === selectedModel.model &&
              (!effort || (bucket.reasoningEffort ?? "unknown") === effort),
          ).tasks;
  const allProjects = tasksByProject(modelTasks, metric);
  const [projectFilter, setProjectFilter] = useState({ key: "", label: "" });
  const projectKey = projectFilter.key;
  const selectedProject = allProjects.find((project) => project.key === projectKey);
  const projects = projectKey === "" ? allProjects : selectedProject ? [selectedProject] : [];
  const filteredTasks = projectKey === "" ? modelTasks : (selectedProject?.tasks ?? []);
  const multipleEnvironments = new Set(tasks.map((task) => task.environmentId)).size > 1;
  const cost = useTaskCost();
  return (
    <div className="space-y-2" aria-busy={pending}>
      <p className="text-xs text-muted-foreground">
        <T>
          Estimated API cost. Threads include identified delegates. Projects count usage where it
          ran.
        </T>
      </p>
      {unsupported && !pending && (
        <p className="text-xs text-muted-foreground">
          <T>Thread and project details are unavailable for some environments.</T>
        </p>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <UsageFilter
          label={gt`Project`}
          value={projectFilter}
          onChange={setProjectFilter}
          options={[
            { key: "", label: gt`All projects` },
            ...allProjects.map((project) => ({
              key: project.key,
              label:
                (project.projectTitle ?? gt`Unattributed`) +
                (multipleEnvironments ? ` · ${project.environmentLabel}` : ""),
            })),
          ]}
        />
        <UsageFilter
          label={gt`Model`}
          value={modelFilter}
          onChange={(model) => {
            setEffort("");
            setModelFilter(model);
          }}
          options={[
            { key: "", label: gt`All models` },
            ...Array.from(modelOptions.values(), (model) => ({
              key: modelKey(model),
              label: `${model.model} · ${PROVIDER_PRESENTATION[model.provider].label}`,
            })),
          ]}
        />
        {modelFilter.key !== "" && (
          <UsageFilter
            label={gt`Reasoning`}
            value={{ key: effort, label: effort }}
            onChange={(option) => setEffort(option.key)}
            options={[
              { key: "", label: gt`All` },
              ...Array.from(levels, (level) => ({
                key: level,
                label: level === "unknown" ? gt`Unknown` : level,
              })),
            ]}
          />
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_5rem_3.5rem] gap-2 border-b border-border px-2 py-2 text-xs text-muted-foreground sm:grid-cols-[minmax(0,1fr)_7rem_5rem] sm:gap-3">
        <span>{grouping === "threads" ? gt`Threads` : gt`Projects`}</span>
        <span className="text-right">
          <T>Cost</T>
        </span>
        <span className="text-right">
          <T>Tokens</T>
        </span>
      </div>
      {projects.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {pending ? gt`Loading task usage...` : gt`No activity in this window.`}
        </p>
      ) : grouping === "threads" ? (
        <TaskRows tasks={filteredTasks} metric={metric} />
      ) : (
        projects.map((project) => (
          <Collapsible key={project.key} defaultOpen={projects.length === 1}>
            <CollapsibleTrigger className="group grid w-full grid-cols-[minmax(0,1fr)_5rem_3.5rem] items-center gap-2 border-b border-border/50 px-2 py-2 text-left text-sm hover:bg-muted/50 sm:grid-cols-[minmax(0,1fr)_7rem_5rem] sm:gap-3">
              <span className="flex min-w-0 items-center gap-1">
                <ChevronRightIcon className="size-3.5 shrink-0 transition-transform group-data-panel-open:rotate-90" />
                {project.tasks[0] && <UsageProjectIcon entry={project.tasks[0]} />}
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {project.projectTitle ?? gt`Unattributed`}
                  </span>
                  {multipleEnvironments && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {project.environmentLabel}
                    </span>
                  )}
                </span>
              </span>
              <span className="text-right tabular-nums">{cost(project)}</span>
              <span className="text-right tabular-nums">
                {formatTokens(project.totalTokens, locale)}
              </span>
            </CollapsibleTrigger>
            <CollapsiblePanel animate={false}>
              <TaskRows tasks={project.tasks} metric={metric} nested />
            </CollapsiblePanel>
          </Collapsible>
        ))
      )}
    </div>
  );
}
