// Bootstrap for the standalone Metre frontend. Reads the gateway-provided
// bootstrap config, opens the read-only session stream, and binds the shell.

import "./styles/tokens.css";
import "./styles/motion.css";
import "./components/metre-app.js";
import { MetreApp } from "./components/metre-app.js";
import { GatewayClient } from "./transport/gateway-client.js";
import type { SessionRow, SessionsListResult, ThreadEventEnvelope } from "./transport/rpc-types.js";
import { isSessionRow } from "./transport/rpc-types.js";

interface MetreBootstrapConfig {
  readonly basePath: string;
  readonly assistantName?: string;
  readonly metreWebEnabled?: boolean;
}

declare global {
  interface Window {
    Pinkie?: { metreWeb?: { readonly version: string; readonly ready: boolean } };
  }
}

const BOOTSTRAP_PATH = "/metre/control-ui-config.json";

async function readBootstrap(): Promise<MetreBootstrapConfig> {
  try {
    const response = await fetch(BOOTSTRAP_PATH, { cache: "no-cache" });
    if (!response.ok) {
      throw new Error(`bootstrap ${response.status}`);
    }
    const payload = (await response.json()) as Record<string, unknown>;
    return {
      basePath: typeof payload.basePath === "string" ? payload.basePath : "",
      assistantName: typeof payload.assistantName === "string" ? payload.assistantName : undefined,
      metreWebEnabled: payload.metreWebEnabled === true,
    };
  } catch {
    return { basePath: "", metreWebEnabled: false };
  }
}

function resolveWebSocketUrl(basePath: string): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const normalized = basePath ? basePath.replace(/\/+$/, "") : "";
  return `${scheme}//${location.host}${normalized}`;
}

export async function bootstrap(): Promise<void> {
  const config = await readBootstrap();
  const app = document.querySelector<MetreApp>("metre-app");
  if (!app) {
    return;
  }

  const gateway = new GatewayClient({
    socketFactory: {
      connect: (url: string) => {
        const ws = new WebSocket(url);
        return {
          get readyState() {
            return ws.readyState;
          },
          send: (data: string) => ws.send(data),
          close: () => ws.close(),
          addEventListener: (
            type: string,
            listener: (event?: { readonly data?: unknown }) => void,
          ) => {
            ws.addEventListener(type, (event) => {
              listener(type === "message" ? { data: (event as MessageEvent).data } : undefined);
            });
          },
        };
      },
    },
    scheduler: {
      setTimeout: (fn, delayMs) => window.setTimeout(fn, delayMs),
      clearTimeout: (handle) => window.clearTimeout(handle as number),
    },
    url: resolveWebSocketUrl(config.basePath),
  });

  let sessions: readonly SessionRow[] = [];
  let selectedKey: string | null = new URLSearchParams(location.search).get("session");

  const paint = () => {
    app.model = {
      sessions,
      connection: gateway.getState(),
      selectedKey,
      rpc: gateway,
      onManualRetry: () => gateway.start(),
    };
  };

  const refreshSessions = async () => {
    try {
      const payload = (await gateway.request("sessions.list", {})) as SessionsListResult;
      sessions = (payload.sessions ?? []).filter(isSessionRow);
      paint();
    } catch {
      // PR-1 keeps last known tree on transient read failure.
    }
  };

  gateway.onState(() => paint());
  gateway.onEvent((event) => {
    if (event.event === "sessions.changed") {
      void refreshSessions();
    }
  });
  gateway.onThreadEvent((envelope: ThreadEventEnvelope) => {
    app.onThreadEvent(envelope);
  });

  // The shell owns sidebar selection changes locally (keyboard jump/cycle,
  // click); reflect them back into the URL and the model it was given so a
  // later refresh/share keeps pointing at the same session.
  app.addEventListener("metre-session-jump", (event) => {
    const detail = (event as CustomEvent<{ key: string }>).detail;
    if (!detail || typeof detail.key !== "string") {
      return;
    }
    selectedKey = detail.key;
    const url = new URL(location.href);
    url.searchParams.set("session", detail.key);
    history.replaceState(null, "", url);
    paint();
  });

  paint();
  gateway.start();
  await refreshSessions();

  window.Pinkie = { metreWeb: { version: "pr2c", ready: true } };
}

void bootstrap();
