/**
 * K6 composer-tray: per-pane state for the composer's 「深度研究」 switch.
 *
 * Native counterpart of the `.laolao-research-btn` half of super-pinkie
 * `ui/injections/laolao-capabilities.js`: remembers the armed flag per
 * session, paints optimistically on click, reconciles against
 * `pinkie.research.arm` / `pinkie.research.status`, and reverts with a toast
 * when the gateway call fails. The pure state rules live in
 * `lib/connectors/research-toggle.ts`; this class only adds the request
 * plumbing. The gateway request and toast are injected, so there is no DOM
 * access, no window global and no timer here.
 */
import {
  hasResearchSessionKeyChanged,
  nextResearchArmedState,
  reconcileResearchArmedState,
  revertResearchArmedState,
  type ResearchArmResponse,
} from "../../lib/connectors/research-toggle.ts";

export const RESEARCH_ARM_METHOD = "pinkie.research.arm";
export const RESEARCH_STATUS_METHOD = "pinkie.research.status";
export const RESEARCH_UNAVAILABLE_TOAST = "深度研究开关暂时不可用";

export type ResearchRequest = <T>(method: string, params: unknown) => Promise<T>;

export interface ResearchToggleView {
  armed: boolean;
  busy: boolean;
}

export interface ResearchToggleControllerDeps {
  /** Current gateway request function, or null while disconnected. */
  request: () => ResearchRequest | null;
  toast: (text: string) => void;
  requestUpdate: () => void;
}

export class ResearchToggleController {
  private readonly armedBySession = new Map<string, boolean>();
  private readonly busySessions = new Set<string>();
  private syncedKey: string | undefined;

  constructor(private readonly deps: ResearchToggleControllerDeps) {}

  view(sessionKey: string): ResearchToggleView {
    return {
      armed: this.armedBySession.get(sessionKey) === true,
      busy: this.busySessions.has(sessionKey),
    };
  }

  /**
   * Flips the switch for `sessionKey`. Resolves to the state that was
   * requested (true = arming), or null when the click was ignored.
   */
  async toggle(sessionKey: string): Promise<boolean | null> {
    const request = this.deps.request();
    if (!sessionKey || !request || this.busySessions.has(sessionKey)) {
      return null;
    }
    const on = nextResearchArmedState(this.view(sessionKey).armed);
    this.busySessions.add(sessionKey);
    this.armedBySession.set(sessionKey, on);
    this.deps.requestUpdate();
    try {
      const response = await request<ResearchArmResponse | undefined>(RESEARCH_ARM_METHOD, {
        sessionKey,
        on,
      });
      this.armedBySession.set(sessionKey, reconcileResearchArmedState(response));
    } catch {
      this.armedBySession.set(sessionKey, revertResearchArmedState(on));
      this.deps.toast(RESEARCH_UNAVAILABLE_TOAST);
    } finally {
      this.busySessions.delete(sessionKey);
      this.deps.requestUpdate();
    }
    return on;
  }

  /** Re-reads the gateway's armed flag; failures keep the remembered state. */
  async sync(sessionKey: string): Promise<void> {
    const request = this.deps.request();
    if (!sessionKey || !request) {
      return;
    }
    this.syncedKey = sessionKey;
    try {
      const response = await request<ResearchArmResponse | undefined>(RESEARCH_STATUS_METHOD, {
        sessionKey,
      });
      this.armedBySession.set(sessionKey, reconcileResearchArmedState(response));
      this.deps.requestUpdate();
    } catch {
      // Same as the injection: a failed status read leaves the switch as it was.
    }
  }

  /** Syncs once per session switch, mirroring the injection's `dataset.key` check. */
  syncIfSessionChanged(sessionKey: string): void {
    if (sessionKey && hasResearchSessionKeyChanged(this.syncedKey, sessionKey)) {
      void this.sync(sessionKey);
    }
  }

  /** After a run ends the gateway has consumed the mark; re-read it when it was on. */
  onRunEnded(sessionKey: string): void {
    if (this.armedBySession.get(sessionKey) === true) {
      void this.sync(sessionKey);
    }
  }
}
