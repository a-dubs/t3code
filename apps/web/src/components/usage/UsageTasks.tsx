import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { TaskTotals } from "@t3tools/shared/usageMerge";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { ChevronRightIcon, FolderIcon } from "lucide-react";
import { T, useGT, useLocale } from "gt-react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { ProjectFavicon } from "../ProjectFavicon";
import { useProject } from "../../state/entities";
import { rankRootTasks, tasksByProject } from "./usageBreakdown";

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

export function UsageTasks({
  tasks,
  grouping,
  metric,
  pending,
  unsupported,
}: {
  readonly tasks: readonly TaskTotals[];
  readonly grouping: "threads" | "projects";
  readonly metric: "cost" | "tokens";
  readonly pending: boolean;
  readonly unsupported: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const allProjects = tasksByProject(tasks, metric);
  const [projectKey, setProjectKey] = useState("");
  const selectedProject = allProjects.find((project) => project.key === projectKey);
  const projects = selectedProject ? [selectedProject] : allProjects;
  const roots =
    grouping === "threads" ? rankRootTasks(selectedProject?.tasks ?? tasks, metric) : [];
  const grid =
    "grid grid-cols-[minmax(0,1fr)_5rem_3.5rem] items-center gap-2 border-b border-border/50 px-2 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_7rem_5rem] sm:gap-3";
  const multipleEnvironments = new Set(tasks.map((task) => task.environmentId)).size > 1;
  const cost = (entry: { records: number; unpricedRecords: number; costUsd: number }) =>
    entry.records > 0 && entry.unpricedRecords >= entry.records
      ? gt`Unknown`
      : entry.unpricedRecords > 0
        ? gt`At least ${{ cost: formatUsd(entry.costUsd, locale) }}`
        : formatUsd(entry.costUsd, locale);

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
          <T>Update connected servers to include their task breakdown.</T>
        </p>
      )}
      <label className="flex items-center gap-2 text-sm">
        <T>Project</T>
        <select
          className="rounded border border-border bg-background px-2 py-1"
          value={selectedProject?.key ?? ""}
          onChange={(event) => setProjectKey(event.currentTarget.value)}
        >
          <option value="">{gt`All projects`}</option>
          {allProjects.map((project) => (
            <option key={project.key} value={project.key}>
              {project.projectTitle ?? gt`Unattributed`}
              {multipleEnvironments ? ` · ${project.environmentLabel}` : ""}
            </option>
          ))}
        </select>
      </label>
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
        roots.map(([key, { entry, children }]) => (
          <div key={key} className={grid}>
            {entry.task ? (
              <div className="min-w-0">
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId: entry.environmentId, threadId: entry.task.threadId }}
                  className="block truncate hover:underline"
                >
                  {entry.task.title || gt`Untitled task`}
                </Link>
                {children.length > 0 && (
                  <details className="text-xs text-muted-foreground">
                    <summary>
                      <T>Delegated usage</T>
                    </summary>
                    {children.map((child) => (
                      <div key={child.task?.threadId} className="truncate">
                        {child.task?.title} · {cost(child)}
                      </div>
                    ))}
                  </details>
                )}
              </div>
            ) : (
              <span>
                <T>Unattributed</T>
              </span>
            )}
            <span className="text-right tabular-nums">{cost(entry)}</span>
            <span className="text-right tabular-nums">
              {formatTokens(entry.totalTokens, locale)}
            </span>
          </div>
        ))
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
              {project.tasks.map((entry) => (
                <div
                  key={entry.task?.threadId ?? "unattributed"}
                  className="grid grid-cols-[minmax(0,1fr)_5rem_3.5rem] items-center gap-2 border-b border-border/50 py-2 pr-2 pl-16 text-sm sm:grid-cols-[minmax(0,1fr)_7rem_5rem] sm:gap-3"
                >
                  {entry.task === null ? (
                    <span className="text-muted-foreground">
                      <T>Unattributed</T>
                    </span>
                  ) : (
                    <Link
                      to="/$environmentId/$threadId"
                      params={{ environmentId: entry.environmentId, threadId: entry.task.threadId }}
                      className="truncate text-foreground hover:underline"
                    >
                      {entry.task.title || gt`Untitled task`}
                    </Link>
                  )}
                  <span className="text-right tabular-nums">{cost(entry)}</span>
                  <span className="text-right tabular-nums">
                    {formatTokens(entry.totalTokens, locale)}
                  </span>
                </div>
              ))}
            </CollapsiblePanel>
          </Collapsible>
        ))
      )}
    </div>
  );
}
