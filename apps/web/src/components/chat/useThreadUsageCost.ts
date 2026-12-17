import { useAtomValue } from "@effect/atom-react";
import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useClientSettings } from "../../hooks/useSettings";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";

export function useThreadUsageCost(
  thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null | undefined,
  view: "thread" | "turn",
) {
  const includeTurns = useClientSettings(
    (settings) => settings.threadDetailsItems.turnCost === true,
  );
  const environmentId = view === "turn" && !includeTurns ? null : (thread?.environmentId ?? null);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const diagnostics = useEnvironmentScope(environmentId, AuthDiagnosticsReadScope);
  const orchestration = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  return useEnvironmentQueryData(
    thread &&
      environmentId &&
      diagnostics &&
      orchestration &&
      config?.environment.capabilities.threadUsageCost === true
      ? orchestrationEnvironment.threadUsageCost({
          environmentId,
          input: { threadId: thread.threadId, ...(includeTurns ? { includeTurns: true } : {}) },
        })
      : null,
  );
}
