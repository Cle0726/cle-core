// Gateway RPC handlers for the Metre web frontend's operator-controlled enable preference.
import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import { loadMetreWebConfig, setMetreWebEnabled } from "../../infra/metre-web-preference.js";
import { formatForLog } from "../ws-log.js";
import type { GatewayRequestHandlers } from "./types.js";

/** Gateway request handlers for reading and updating the Metre web enable preference. */
export const metreWebPreferenceHandlers: GatewayRequestHandlers = {
  "pinkie.metreWeb.status": async ({ respond }) => {
    try {
      const cfg = await loadMetreWebConfig();
      respond(true, { enabled: cfg.enabled });
    } catch (err) {
      respond(false, undefined, errorShape(ErrorCodes.UNAVAILABLE, formatForLog(err)));
    }
  },
  "pinkie.metreWeb.set": async ({ params, respond }) => {
    if (typeof params.enabled !== "boolean") {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, "pinkie.metreWeb.set requires enabled: boolean"),
      );
      return;
    }
    try {
      const cfg = await setMetreWebEnabled(params.enabled);
      respond(true, { enabled: cfg.enabled });
    } catch (err) {
      respond(false, undefined, errorShape(ErrorCodes.UNAVAILABLE, formatForLog(err)));
    }
  },
};
