import { createConnectorPanel, type ConnectorPanelHandle } from "../connectors/connector-panel.ts";
import {
  createResearchToggleMount,
  type ResearchToggleHandle,
} from "../connectors/research-button.ts";
import { createCronPanel, type CronPanelHandle } from "./cron-panel.ts";

export interface CapabilitiesPublicApi {
  mount(target: Element | null | undefined): void;
}

export interface InstallCapabilitiesOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
  request?: (name: string, params?: Record<string, unknown>, timeout?: number) => Promise<unknown>;
}

export type CapabilitiesBootHandle = {
  readonly publicApi: CapabilitiesPublicApi;
  dispose: () => void;
};

type GatewayRequest = (
  name: string,
  params?: Record<string, unknown>,
  timeout?: number,
) => Promise<unknown>;

type PollStop = (() => void) | { stop?: () => void; dispose?: () => void } | undefined | void;

type PinkieDomWatchHost = {
  domWatch?: {
    poll?: (fn: () => void, intervalMs: number) => PollStop;
  };
};

const PUBLIC_API_KEY = "__pinkieCapabilities";
const SIDEBAR_KEY = "__laolaoSidebar";
const NOT_CONNECTED_MESSAGE = "还没连上碧琪，稍等一下再试。";

function resolveWindow(
  options: InstallCapabilitiesOptions,
): (Window & Record<string, unknown>) | undefined {
  if (options.win) {
    return options.win;
  }
  if (typeof window === "undefined") {
    return undefined;
  }
  return window as unknown as Window & Record<string, unknown>;
}

function isElementLike(value: unknown): value is Element {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { querySelector?: unknown }).querySelector === "function"
  );
}

function stopPoll(stop: PollStop): void {
  if (typeof stop === "function") {
    stop();
    return;
  }
  if (stop && typeof stop === "object") {
    if (typeof stop.stop === "function") {
      stop.stop();
    } else if (typeof stop.dispose === "function") {
      stop.dispose();
    }
  }
}

export function installCapabilities(
  options: InstallCapabilitiesOptions = {},
): CapabilitiesBootHandle | null {
  const win = resolveWindow(options);
  const doc = options.doc ?? win?.document;
  if (!win || !doc) {
    return null;
  }
  if (win[PUBLIC_API_KEY]) {
    return null;
  }

  const request: GatewayRequest = (name, params = {}, timeout = 20_000) => {
    if (options.request) {
      return options.request(name, params, timeout);
    }
    const sidebar = win[SIDEBAR_KEY] as { gwRequest?: GatewayRequest } | undefined;
    const gwRequest = sidebar?.gwRequest;
    if (typeof gwRequest !== "function") {
      return Promise.reject(new Error(NOT_CONNECTED_MESSAGE));
    }
    return gwRequest(name, params, timeout);
  };

  const cronPanel: CronPanelHandle = createCronPanel({ doc, request });
  const connectorPanel: ConnectorPanelHandle = createConnectorPanel({ doc, request });
  const researchToggle: ResearchToggleHandle = createResearchToggleMount({ win, doc, request });

  function mount(target: Element | null | undefined): void {
    if (!target || target.querySelector("[data-pinkie-capabilities]")) {
      return;
    }
    const wrapper = doc.createElement("div");
    wrapper.setAttribute("data-pinkie-capabilities", "1");
    cronPanel.mount(wrapper);
    connectorPanel.mount(wrapper);
    const footer = target.querySelector(".pinkie-user-settings__footer");
    if (footer && footer.parentNode) {
      footer.parentNode.insertBefore(wrapper, footer);
    } else {
      target.appendChild(wrapper);
    }
  }

  function checkVisible(): void {
    mount(doc.querySelector("#laolao-user-settings .pinkie-user-settings__scroll"));
  }

  const publicApi: CapabilitiesPublicApi = { mount };
  win[PUBLIC_API_KEY] = publicApi;

  const onSettingsReady = (event: Event): void => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    mount(isElementLike(detail) ? detail : null);
  };
  win.addEventListener("pinkie:settings-ready", onSettingsReady);

  let domReadyListening = false;
  const onDomReady = (): void => {
    domReadyListening = false;
    checkVisible();
  };
  if (doc.readyState === "loading") {
    domReadyListening = true;
    doc.addEventListener("DOMContentLoaded", onDomReady, { once: true });
  } else {
    checkVisible();
  }

  researchToggle.mountAll();

  const host: Record<string, unknown> = win;
  const pinkie = host.Pinkie as PinkieDomWatchHost | undefined;
  const poll = pinkie?.domWatch?.poll;
  const startPoll = (fn: () => void, intervalMs: number): PollStop => {
    if (typeof poll === "function") {
      return poll(fn, intervalMs);
    }
    const id = win.setInterval(fn, intervalMs);
    return () => win.clearInterval(id);
  };
  const stopResearchPoll = startPoll(() => researchToggle.mountAll(), 1000);
  const stopVisiblePoll = startPoll(checkVisible, 1200);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    stopPoll(stopResearchPoll);
    stopPoll(stopVisiblePoll);
    win.removeEventListener("pinkie:settings-ready", onSettingsReady);
    if (domReadyListening) {
      doc.removeEventListener("DOMContentLoaded", onDomReady);
      domReadyListening = false;
    }
    cronPanel.dispose();
    connectorPanel.dispose();
    researchToggle.dispose();
    if (win[PUBLIC_API_KEY] === publicApi) {
      delete win[PUBLIC_API_KEY];
    }
  };

  return { publicApi, dispose };
}
