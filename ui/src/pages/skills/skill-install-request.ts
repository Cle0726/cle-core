import {
  SIDEBAR_PUBLISH_KEY,
  type SidebarHandle,
} from "../../lib/sidebar-publish/sidebar-publish.ts";
import { SKILL_INSTALL_MESSAGES } from "./skill-install-helpers.ts";

/** Use the *current* sidebar owner, even if the route snapshot is stale.
 * Never replay an already attempted install through the bare gateway. */
export function requestSkillInstall(
  method: string,
  params: Record<string, unknown>,
  fallback?: () => Promise<unknown>,
): Promise<unknown> {
  const sidebar = (window as unknown as Record<string, SidebarHandle | undefined>)[
    SIDEBAR_PUBLISH_KEY
  ];
  if (typeof sidebar?.gwRequest === "function") {
    return sidebar.gwRequest(method, params, 120_000);
  }
  return fallback ? fallback() : Promise.reject(new Error(SKILL_INSTALL_MESSAGES.disconnected));
}
