// Module singleton wiring the dsh-compat community plugin manager/host to
// this host's state directory, the same pattern as
// src/agents/worktrees/service.ts's `managedWorktrees`. Gateway methods and
// the tool aggregation point import `communityPlugins` from here rather than
// constructing their own CommunityPluginManager/CommunityPluginHost.
import path from "node:path";
import {
  CommunityPluginHost,
  CommunityPluginManager,
} from "../../packages/dsh-compat/src/index.js";
import { getRuntimeConfig } from "../config/config.js";
import { resolveStateDir } from "../config/paths.js";
import { createSubsystemLogger } from "../logging/subsystem.js";

const log = createSubsystemLogger("community-plugins");

const hostLogger = {
  info: (message: string) => log.info(message),
  warn: (message: string) => log.warn(message),
};

function communityPluginsRoot(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveStateDir(env), "community-plugins");
}

export const communityPluginManager = new CommunityPluginManager({
  rootDir: communityPluginsRoot(),
});

export const communityPluginHost = new CommunityPluginHost(
  communityPluginManager,
  hostLogger,
  () => {
    try {
      return getRuntimeConfig().communityPlugins ?? { enabled: false };
    } catch {
      return { enabled: false };
    }
  },
);
