import { MONTH_ROW_LIMIT, monthlyUsageRpc } from "./monthly-usage-rpc.js";
import { unsafeCSS, type ReactiveController, type ReactiveControllerHost } from "lit";
import recapTelemetryCss from "../styles/boot/842-recap-telemetry.css?inline";
import type { MetreAppModel } from "../components/metre-app.js";
import { bindRecapTelemetryLive, type RecapTelemetryWireHandle } from "../controllers/recap-telemetry-wire.js";
import type { StorageLike } from "../state/workspace-prefs-bridge.js";

export const recapTelemetryStyles = unsafeCSS(recapTelemetryCss);

interface RecapHost extends ReactiveControllerHost {
  readonly model: Pick<MetreAppModel, "connection" | "lockStatus" | "rpc" | "sessions">;
}

function localStorageIfAvailable(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Install against the existing Metre live model; the gallery and scenarios supply no live RPC. */
export function install(host: RecapHost & EventTarget) {
  let wire: RecapTelemetryWireHandle | null = null;
  let wireRpc: MetreAppModel["rpc"] = null;
  let sessionKeys: readonly string[] = [];
  let wasConnected = false;
  const dispose = () => {
    wire?.dispose();
    wire = null;
    wireRpc = null;
    sessionKeys = [];
    wasConnected = false;
  };

  const controller: ReactiveController = {
    hostConnected: () => host.requestUpdate(),
    hostDisconnected: dispose,
    hostUpdated() {
      const { rpc, connection, lockStatus, sessions } = host.model;
      if (!rpc || lockStatus?.locked) {
        dispose();
        return;
      }
      if (rpc !== wireRpc) {
        dispose();
        wireRpc = rpc;
        wire = bindRecapTelemetryLive({
          target: host,
          rpc: monthlyUsageRpc(rpc),
          storage: localStorageIfAvailable(),
          getConnectionState: () => host.model.lockStatus?.locked ? "disconnected" : host.model.connection,
          onChange: () => host.requestUpdate(),
        });
      }
      const keys = [...new Set(sessions.map((row) => row.key))].toSorted();
      const changed = keys.length !== sessionKeys.length || keys.some((key, index) => key !== sessionKeys[index]);
      const connected = connection === "connected" && keys.length > 0;
      if (connected && (!wasConnected || changed)) {
        void wire?.syncSessions(keys, { force: !wasConnected });
      }
      sessionKeys = keys;
      wasConnected = connected;
    },
  };
  host.addController(controller);
  return {
    fields: () => {
      if (host.model.lockStatus?.locked || !host.model.sessions.length || host.model.rpc !== wireRpc || !wire) {
        return undefined;
      }
      const fields = wire.getModelFields();
      // Gateway totals include hidden rows. A full page gives only a lower bound on the count.
      if (fields.recap && wire.getLoader().getSnapshot().perSessionUsage.size >= MONTH_ROW_LIMIT) {
        const lines = fields.recap.lines.map((line) => line.replace("共 ", "至少有 "));
        return { ...fields, recap: { ...fields.recap, lines } };
      }
      return fields;
    },
    notifyThreadEvent: () => {
      if (wasConnected) {
        wire?.notifyThreadEvent();
      }
    },
  };
}
