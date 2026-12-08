// Pinkie composer deep-research toggle button (K6-14, laolao-capabilities.js
// `.laolao-research-btn` piece).
//
// Ported from the Pinkie injection: a button next to the composer actions
// that arms the gateway so the next message is handled as deep research. It
// never intercepts sending; it only flips the gateway-side flag and re-syncs
// from `pinkie.research.status` when the session changes or a `chat` event
// for that session arrives (the flag is consumed once the message goes out).
// State decisions live in `./research-toggle.ts`; this file owns the DOM and
// gateway wiring. The caller drives re-scans by calling `mountAll()`.

import {
  hasResearchSessionKeyChanged,
  nextResearchArmedState,
  reconcileResearchArmedState,
  revertResearchArmedState,
  type ResearchArmResponse,
} from "./research-toggle.ts";

export type ResearchRequestFn = (
  name: string,
  params?: Record<string, unknown>,
  timeout?: number,
) => Promise<unknown>;

export interface ResearchToggleDeps {
  win: Window & Record<string, unknown>;
  doc: Document;
  request: ResearchRequestFn;
}

export interface ResearchToggleHandle {
  mountAll(): void;
  dispose(): void;
}

interface GatewayEventDetail {
  event?: string;
  payload?: { sessionKey?: string };
}

const RESEARCH_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/><path class="laolao-research-btn__spark" d="M10.5 7.6l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z"/></svg>';
const ARM_TIMEOUT_MS = 8000;
const STATUS_TIMEOUT_MS = 6000;

function paintResearch(btn: HTMLButtonElement, on: boolean): void {
  btn.setAttribute("aria-pressed", String(on));
  btn.classList.toggle("is-on", on);
  btn.title = on
    ? "下一条消息会做深度研究（再点一下取消）"
    : "深度研究：查资料、交叉核对，写成带来源的报告";
}

export function createResearchToggleMount(deps: ResearchToggleDeps): ResearchToggleHandle {
  const { win, doc, request } = deps;
  // sessionKey → armed
  const researchState = new Map<string, boolean>();
  const mounted = new Set<HTMLButtonElement>();
  let disposed = false;

  const researchKey = (node: Element): string =>
    (win["__laolaoRichApi"] as { sessionFor?: (n: Element) => string } | undefined)?.sessionFor?.(
      node,
    ) ||
    new URL(win.location.href).searchParams.get("session") ||
    "";

  const toast = (message: string): void => {
    const fn = win["__laolaoToast"];
    if (typeof fn === "function") {
      (fn as (m: string) => void)(message);
    }
  };

  async function syncResearch(btn: HTMLButtonElement): Promise<void> {
    const key = researchKey(btn);
    if (!key) {
      return;
    }
    if (hasResearchSessionKeyChanged(btn.dataset.key, key)) {
      btn.dataset.key = key;
      paintResearch(btn, Boolean(researchState.get(key)));
    }
    try {
      const r = await request("pinkie.research.status", { sessionKey: key }, STATUS_TIMEOUT_MS);
      const armed = reconcileResearchArmedState(r as ResearchArmResponse | undefined);
      researchState.set(key, armed);
      if (!disposed && btn.dataset.key === key) {
        paintResearch(btn, armed);
      }
    } catch {
      // Keep the cached state; the next sync retries.
    }
  }

  async function onClick(btn: HTMLButtonElement): Promise<void> {
    const key = researchKey(btn);
    if (!key || btn.disabled) {
      return;
    }
    const on = nextResearchArmedState(btn.classList.contains("is-on"));
    btn.disabled = true;
    paintResearch(btn, on);
    try {
      const r = await request("pinkie.research.arm", { sessionKey: key, on }, ARM_TIMEOUT_MS);
      const armed = reconcileResearchArmedState(r as ResearchArmResponse | undefined);
      researchState.set(key, armed);
      paintResearch(btn, armed);
    } catch {
      paintResearch(btn, revertResearchArmedState(on));
      toast("深度研究开关暂时不可用");
    } finally {
      btn.disabled = false;
    }
    if (on) {
      btn.closest(".agent-chat__input")?.querySelector("textarea")?.focus();
    }
  }

  function researchButton(actions: Element): HTMLButtonElement {
    const btn = doc.createElement("button");
    btn.className = "laolao-research-btn";
    btn.type = "button";
    btn.innerHTML = `${RESEARCH_ICON}<span>深度研究</span>`;
    btn.setAttribute("aria-label", "深度研究");
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => {
      void onClick(btn);
    });
    actions.append(btn);
    mounted.add(btn);
    return btn;
  }

  function mountAll(): void {
    if (disposed) {
      return;
    }
    for (const actions of doc.querySelectorAll(".agent-chat__composer-actions")) {
      const existing = actions.querySelector<HTMLButtonElement>(":scope > .laolao-research-btn");
      if (!existing) {
        void syncResearch(researchButton(actions));
      } else if (hasResearchSessionKeyChanged(existing.dataset.key, researchKey(existing))) {
        void syncResearch(existing);
      }
    }
  }

  // Once sent, the flag is consumed by that message: re-sync lit buttons
  // for the session (the gateway is the source of truth).
  const onGatewayEvent = (event: Event): void => {
    const detail = (event as CustomEvent<GatewayEventDetail | undefined>).detail;
    const sessionKey = detail?.payload?.sessionKey;
    if (!sessionKey || detail?.event !== "chat") {
      return;
    }
    for (const btn of doc.querySelectorAll<HTMLButtonElement>(".laolao-research-btn.is-on")) {
      if (btn.dataset.key === sessionKey) {
        void syncResearch(btn);
      }
    }
  };
  win.addEventListener("pinkie:gateway-event", onGatewayEvent);

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    win.removeEventListener("pinkie:gateway-event", onGatewayEvent);
    for (const btn of mounted) {
      btn.remove();
    }
    mounted.clear();
    researchState.clear();
  }

  return { mountAll, dispose };
}
