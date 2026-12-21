// Gateway RPC methods for the dsh-compat community (tool-only DeepSeek
// Harness) plugin system: install lifecycle (preview/confirm/cancel),
// the installed-plugin manager (list/setEnabled/remove/setAgentAccess),
// a status probe, and the market search backing the market page's list.
// See packages/dsh-compat/README.md's "Gateway interface" section for the
// full per-method contract these mirror.
import {
  CommunityPluginError,
  parseSource,
  SourceError,
  PERMISSION_KINDS,
  type CommunityPluginHost,
  type CommunityPluginManager,
  type InstallPreview,
  type InstalledPluginRecord,
  type LoadReport,
  type PermissionKind,
} from "../../../packages/dsh-compat/src/index.js";
import {
  ErrorCodes,
  errorShape,
  validateCommunityPluginsCancelParams,
  validateCommunityPluginsConfirmParams,
  validateCommunityPluginsListParams,
  validateCommunityPluginsMarketSearchParams,
  validateCommunityPluginsPreviewParams,
  validateCommunityPluginsRemoveParams,
  validateCommunityPluginsSetAgentAccessParams,
  validateCommunityPluginsSetEnabledParams,
  validateCommunityPluginsStatusParams,
} from "../../../packages/gateway-protocol/src/index.js";
import { communityPluginHost, communityPluginManager } from "../../community-plugins/service.js";
import type { GatewayRequestHandlers } from "./types.js";

type ManagerService = Pick<
  CommunityPluginManager,
  | "preview"
  | "cancel"
  | "confirm"
  | "list"
  | "setEnabled"
  | "remove"
  | "setAgentAccess"
  | "searchMarket"
>;
type HostService = Pick<CommunityPluginHost, "ensureLoaded" | "reload">;

export type CommunityPluginsService = {
  manager: ManagerService;
  host: HostService;
};

type Respond = Parameters<GatewayRequestHandlers[string]>[0]["respond"];

function invalidParams(respond: Respond): void {
  respond(
    false,
    undefined,
    errorShape(ErrorCodes.INVALID_REQUEST, "invalid communityPlugins parameters"),
  );
}

const PERMISSION_KIND_SET = new Set<string>(PERMISSION_KINDS);
function isPermissionKind(value: string): value is PermissionKind {
  return PERMISSION_KIND_SET.has(value);
}

/** Domain errors from the manager/source layer are refusals the caller can fix; anything else is a transport-level failure. */
function respondDomainError(respond: Respond, error: unknown): void {
  if (error instanceof CommunityPluginError || error instanceof SourceError) {
    respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, error.message));
    return;
  }
  respond(
    false,
    undefined,
    errorShape(ErrorCodes.UNAVAILABLE, error instanceof Error ? error.message : String(error)),
  );
}

type PluginStatus = { status: "ready" | "disabled" | "error"; statusReason?: string };

export function toInstalledPlugin(record: InstalledPluginRecord, status?: PluginStatus) {
  return {
    id: record.id,
    packageName: record.packageName,
    version: record.version,
    description: record.description,
    license: record.license,
    sourceSpec: record.sourceSpec,
    installedAt: record.installedAt,
    enabled: record.enabled,
    acceptedPermissions: record.acceptedPermissions,
    allowAgents: record.allowAgents,
    tools: record.tools,
    ...(status
      ? {
          status: status.status,
          ...(status.statusReason ? { statusReason: status.statusReason } : {}),
        }
      : {}),
  };
}

export function toPreviewResult(preview: InstallPreview) {
  const { inspection } = preview;
  return {
    token: preview.token,
    id: preview.id,
    sourceSpec: preview.sourceSpec,
    packageName: inspection.packageName,
    version: inspection.version,
    description: inspection.description,
    license: inspection.license,
    entry: inspection.entry,
    files: inspection.files,
    requiredServices: inspection.requiredServices,
    optionalServices: inspection.optionalServices,
    hostEvents: inspection.hostEvents,
    permissions: inspection.permissions,
    requiredPermissions: preview.requiredPermissions,
    tools: inspection.tools,
    supported: inspection.supported,
    refusals: inspection.refusals,
    notes: inspection.notes,
    alreadyInstalled: preview.alreadyInstalled,
    expiresAt: preview.expiresAt,
  };
}

/** `ready` unless disabled, or the host's last load attempt for this plugin failed. */
export function statusFor(record: InstalledPluginRecord, report: LoadReport): PluginStatus {
  if (!record.enabled) {
    return { status: "disabled" };
  }
  const failure = report.failed.find((entry) => entry.id === record.id);
  if (failure) {
    return { status: "error", statusReason: failure.reason };
  }
  return { status: "ready" };
}

export function createCommunityPluginsHandlers(
  service: CommunityPluginsService,
): GatewayRequestHandlers {
  return {
    "communityPlugins.status": async ({ params, respond, context }) => {
      if (!validateCommunityPluginsStatusParams(params)) {
        invalidParams(respond);
        return;
      }
      const cfg = context.getRuntimeConfig().communityPlugins;
      const installed = await service.manager.list();
      respond(
        true,
        {
          enabled: cfg?.enabled ?? false,
          allow: cfg?.allow ?? null,
          deny: cfg?.deny ?? null,
          installedCount: installed.length,
        },
        undefined,
      );
    },
    "communityPlugins.market.search": async ({ params, respond }) => {
      if (!validateCommunityPluginsMarketSearchParams(params)) {
        invalidParams(respond);
        return;
      }
      try {
        const result = await service.manager.searchMarket(params);
        respond(true, result, undefined);
      } catch (error) {
        respondDomainError(respond, error);
      }
    },
    "communityPlugins.preview": async ({ params, respond, context }) => {
      if (!validateCommunityPluginsPreviewParams(params)) {
        invalidParams(respond);
        return;
      }
      // The global switch is off by default; refuse the one method that
      // starts a new install (downloads + stages a plugin) before it does
      // anything. list/setEnabled/remove still manage whatever is already
      // installed even while the system is disabled.
      if (!(context.getRuntimeConfig().communityPlugins?.enabled ?? false)) {
        respond(
          false,
          undefined,
          errorShape(
            ErrorCodes.INVALID_REQUEST,
            "社区插件系统未启用（communityPlugins.enabled 为 false），请先在配置中开启。",
          ),
        );
        return;
      }
      // Validate the source string before any download, so a malformed
      // sourceSpec is reported as INVALID_REQUEST rather than UNAVAILABLE.
      try {
        parseSource(params.sourceSpec);
      } catch (error) {
        respondDomainError(respond, error);
        return;
      }
      try {
        const preview = await service.manager.preview(params.sourceSpec);
        respond(true, toPreviewResult(preview), undefined);
      } catch (error) {
        respondDomainError(respond, error);
      }
    },
    "communityPlugins.confirm": async ({ params, respond }) => {
      if (!validateCommunityPluginsConfirmParams(params)) {
        invalidParams(respond);
        return;
      }
      const acceptedPermissions = params.acceptedPermissions;
      if (acceptedPermissions !== undefined) {
        if (!acceptedPermissions.every(isPermissionKind)) {
          invalidParams(respond);
          return;
        }
      }
      try {
        const record = await service.manager.confirm(params.token, { acceptedPermissions });
        await service.host.reload();
        respond(true, toInstalledPlugin(record), undefined);
      } catch (error) {
        respondDomainError(respond, error);
      }
    },
    "communityPlugins.cancel": async ({ params, respond }) => {
      if (!validateCommunityPluginsCancelParams(params)) {
        invalidParams(respond);
        return;
      }
      try {
        respond(true, { cancelled: await service.manager.cancel(params.token) }, undefined);
      } catch (error) {
        respondDomainError(respond, error);
      }
    },
    "communityPlugins.list": async ({ params, respond, context }) => {
      if (!validateCommunityPluginsListParams(params)) {
        invalidParams(respond);
        return;
      }
      try {
        const [records, report] = await Promise.all([
          service.manager.list(),
          context.getRuntimeConfig().communityPlugins?.enabled === true
            ? service.host.ensureLoaded()
            : { loaded: [], failed: [] },
        ]);
        respond(
          true,
          {
            plugins: records.map((record) => toInstalledPlugin(record, statusFor(record, report))),
          },
          undefined,
        );
      } catch (error) {
        respondDomainError(respond, error);
      }
    },
    "communityPlugins.setEnabled": async ({ params, respond }) => {
      if (!validateCommunityPluginsSetEnabledParams(params)) {
        invalidParams(respond);
        return;
      }
      try {
        await service.manager.setEnabled(params.id, params.enabled);
        await service.host.reload();
        respond(true, { id: params.id, enabled: params.enabled }, undefined);
      } catch (error) {
        respondDomainError(respond, error);
      }
    },
    "communityPlugins.remove": async ({ params, respond }) => {
      if (!validateCommunityPluginsRemoveParams(params)) {
        invalidParams(respond);
        return;
      }
      try {
        const removed = await service.manager.remove(params.id);
        if (removed) {
          await service.host.reload();
        }
        respond(true, { removed }, undefined);
      } catch (error) {
        respondDomainError(respond, error);
      }
    },
    "communityPlugins.setAgentAccess": async ({ params, respond }) => {
      if (!validateCommunityPluginsSetAgentAccessParams(params)) {
        invalidParams(respond);
        return;
      }
      try {
        await service.manager.setAgentAccess(params.id, params.agentId, params.allowed);
        await service.host.reload();
        respond(
          true,
          { id: params.id, agentId: params.agentId, allowed: params.allowed },
          undefined,
        );
      } catch (error) {
        respondDomainError(respond, error);
      }
    },
  };
}

export const communityPluginsHandlers = createCommunityPluginsHandlers({
  manager: communityPluginManager,
  host: communityPluginHost,
});
