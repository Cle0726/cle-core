/**
 * K8-3 PR-0b: process-wide default AgentsBridge singleton.
 *
 * Mirrors the `getDefaultThreadEventsSubsystem()` pattern in `thread-events-subsystem.ts`:
 * a lazily constructed, in-memory instance bound to the same default thread-events
 * subsystem, so `agents.bridge.*` RPC handlers have something to call without every
 * gateway boot path having to wire `createAgentsBridge()` by hand.
 *
 * Deliberately its own tiny module (not added to `server-runtime-state.ts`): kx2 is
 * landing new-session/old-session orchestrator wiring in that file concurrently (K8-1
 * P210), and this singleton has no dependency on anything it touches. Kept here so a
 * `git merge gh/main` on either side never has to resolve a shared hunk.
 */
import {
  createAgentsBridge,
  type AgentsBridge,
  type AgentsBridgeOptions,
} from "./agents-bridge/index.js";
import { getDefaultThreadEventsSubsystem } from "./thread-events-subsystem.js";

let defaultBridge: AgentsBridge | null = null;

/** Process-wide lazily created AgentsBridge, used by the gateway RPC handlers by default. */
export function getDefaultAgentsBridge(): AgentsBridge {
  if (!defaultBridge) {
    const subsystem = getDefaultThreadEventsSubsystem();
    const options: AgentsBridgeOptions = {
      threadEventStore: subsystem.events,
      lifecycleTracker: subsystem.lifecycle,
      pendingRequestStore: subsystem.pending,
      continuationTracker: subsystem.continuation,
      registerThread: (input) => subsystem.registerThread(input),
    };
    defaultBridge = createAgentsBridge(options);
  }
  return defaultBridge;
}

/** Drops the cached default instance so tests start from a clean slate. */
export function resetDefaultAgentsBridgeForTests(): void {
  defaultBridge = null;
}
