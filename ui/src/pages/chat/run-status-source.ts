import type { RunStatusGatewayStatus, RunStatusPlan } from "./run-status-describe.ts";

type Request = (method: string, params: { sessionKey: string }) => Promise<unknown>;
type Snapshot = { status: RunStatusGatewayStatus | null; plan: RunStatusPlan | undefined };

/** Read-only source for the selected pane; stale requests cannot cross session changes. */
export function createRunStatusSource(request: Request) {
  let generation = 0;
  return {
    invalidate() {
      generation += 1;
    },
    async refresh(sessionKey: string): Promise<Snapshot | null> {
      const current = ++generation;
      const params = { sessionKey };
      let status: RunStatusGatewayStatus | null;
      try {
        status = (await request("pinkie.run.status", params)) as RunStatusGatewayStatus | null;
      } catch {
        return null;
      }
      if (current !== generation) {
        return null;
      }
      let plan: RunStatusPlan | undefined;
      try {
        const response = (await request("pinkie.plan.get", params)) as {
          plan?: RunStatusPlan;
        } | null;
        plan = response?.plan ?? null;
      } catch {
        // Older gateways may not support plans.
      }
      return current === generation ? { status, plan } : null;
    },
  };
}
