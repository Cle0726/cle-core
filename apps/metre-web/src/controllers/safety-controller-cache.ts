// Pure safety-controller rebuild-decision extracted from metre-app.ts (W0,
// K8-3 dispatch 12-07): decides whether a cached SafetyAndA11yController
// must be rebuilt.

import type { SafetyControllerPorts } from "./safety-controller.js";

/**
 * Decides whether a cached SafetyAndA11yController must be rebuilt: whenever
 * the caller-supplied ports object identity changes, or the resolved
 * `approvalThreadId` (always `selectedKey ?? ""`, never the value embedded in
 * `basePorts`) changes. Kept as a pure, DOM-free decision so the rebuild
 * policy is directly unit-testable without constructing a real controller --
 * `ApprovalController`'s threadId is fixed at construction time, so there is
 * no in-place setter and a changed id always means a fresh controller.
 */
export function safetyControllerCacheKeyChanged(
  cached: { readonly basePorts: SafetyControllerPorts; readonly approvalThreadId: string } | null,
  basePorts: SafetyControllerPorts | null,
  selectedKey: string | null,
): boolean {
  const approvalThreadId = selectedKey ?? "";
  if (!cached) {
    return basePorts !== null;
  }
  if (basePorts === null) {
    return true;
  }
  return cached.basePorts !== basePorts || cached.approvalThreadId !== approvalThreadId;
}
