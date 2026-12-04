// Gateway Protocol schema module defines protocol validation shapes.
import { Type } from "typebox";
import { NonEmptyString } from "./primitives.js";

/**
 * Community plugin (dsh-compat) protocol schemas.
 *
 * Backs the `communityPlugins.*` gateway methods: a market search over
 * tool-only DeepSeek Harness (dsh) plugins, the two-step preview/confirm
 * install flow, the installed-plugin manager, and the unrestricted/metre
 * per-agent opt-in. See `packages/dsh-compat/README.md` for the full
 * narrative spec these mirror.
 */

/** Permission kinds the compatibility layer's static inspection can flag. */
export const CommunityPluginPermissionKindSchema = Type.String({
  enum: ["credentials", "filesystem", "network", "exec"],
});

/** One piece of static evidence backing a flagged permission kind. */
export const CommunityPluginPermissionEvidenceSchema = Type.Object(
  {
    file: NonEmptyString,
    line: Type.Integer({ minimum: 0 }),
    text: Type.String(),
  },
  { additionalProperties: false },
);

/** One inspected file in a previewed or installed plugin package. */
export const CommunityPluginFileEntrySchema = Type.Object(
  {
    path: NonEmptyString,
    size: Type.Integer({ minimum: 0 }),
    sha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  },
  { additionalProperties: false },
);

/** Tool registered by a loaded community plugin, as shown to clients. */
export const CommunityPluginToolSummarySchema = Type.Object(
  {
    name: NonEmptyString,
    description: Type.String(),
  },
  { additionalProperties: false },
);

/** Live load/run status of an installed community plugin. */
export const CommunityPluginStatusSchema = Type.String({
  enum: ["ready", "disabled", "error"],
});

/** Installed community plugin record returned by list/confirm/mutation methods. */
export const InstalledCommunityPluginSchema = Type.Object(
  {
    id: NonEmptyString,
    packageName: NonEmptyString,
    version: Type.String(),
    description: Type.String(),
    license: Type.String(),
    sourceSpec: NonEmptyString,
    installedAt: NonEmptyString,
    enabled: Type.Boolean(),
    acceptedPermissions: Type.Array(CommunityPluginPermissionKindSchema),
    allowAgents: Type.Array(NonEmptyString),
    tools: Type.Array(CommunityPluginToolSummarySchema),
    status: Type.Optional(CommunityPluginStatusSchema),
    statusReason: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/** Empty request payload for `communityPlugins.status`. */
export const CommunityPluginsStatusParamsSchema = Type.Object({}, { additionalProperties: false });

/** Whether the community plugin system is reachable, and its config gates. */
export const CommunityPluginsStatusResultSchema = Type.Object(
  {
    enabled: Type.Boolean(),
    allow: Type.Union([Type.Array(NonEmptyString), Type.Null()]),
    deny: Type.Union([Type.Array(NonEmptyString), Type.Null()]),
    installedCount: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

const MARKET_SEARCH_QUERY_MAX_LENGTH = 200;
const MARKET_SEARCH_LIMIT_MIN = 1;
const MARKET_SEARCH_LIMIT_MAX = 100;
const MARKET_SEARCH_LIMIT_DEFAULT = 30;

/** Market search request: `query` is a free-text filter, omit for the default list. */
export const CommunityPluginsMarketSearchParamsSchema = Type.Object(
  {
    query: Type.Optional(Type.String({ maxLength: MARKET_SEARCH_QUERY_MAX_LENGTH })),
    limit: Type.Optional(
      Type.Integer({ minimum: MARKET_SEARCH_LIMIT_MIN, maximum: MARKET_SEARCH_LIMIT_MAX }),
    ),
  },
  { additionalProperties: false },
);

/** One market search result entry: curated sample or live GitHub search hit. */
export const CommunityPluginMarketEntrySchema = Type.Object(
  {
    sourceSpec: NonEmptyString,
    owner: NonEmptyString,
    repo: NonEmptyString,
    name: NonEmptyString,
    description: Type.Optional(Type.String()),
    stars: Type.Integer({ minimum: 0 }),
    version: Type.Optional(Type.String()),
    compatible: Type.Boolean(),
    incompatibleReason: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/** Market search response; `degraded` is set when live GitHub search failed. */
export const CommunityPluginsMarketSearchResultSchema = Type.Object(
  {
    results: Type.Array(CommunityPluginMarketEntrySchema),
    degraded: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);

/** Step 1 of install: `sourceSpec` is a `github:owner/repo[@ref][/subdir]` or `npm:name[@version]` string. */
export const CommunityPluginsPreviewParamsSchema = Type.Object(
  { sourceSpec: NonEmptyString },
  { additionalProperties: false },
);

/** Install preview: what the plugin would register, need, and whether it's refused. */
export const CommunityPluginsPreviewResultSchema = Type.Object(
  {
    token: Type.String(),
    id: NonEmptyString,
    sourceSpec: NonEmptyString,
    packageName: NonEmptyString,
    version: Type.String(),
    description: Type.String(),
    license: Type.String(),
    entry: Type.String(),
    files: Type.Array(CommunityPluginFileEntrySchema),
    requiredServices: Type.Array(NonEmptyString),
    optionalServices: Type.Array(NonEmptyString),
    hostEvents: Type.Array(NonEmptyString),
    permissions: Type.Record(
      CommunityPluginPermissionKindSchema,
      Type.Array(CommunityPluginPermissionEvidenceSchema),
    ),
    requiredPermissions: Type.Array(CommunityPluginPermissionKindSchema),
    /**
     * Static, trustworthy preview of the tools this plugin would register —
     * read without running the plugin. Empty when `supported` is `false`,
     * including the case where a registration's name could not be read as
     * a literal (that is itself one of `refusals`).
     */
    tools: Type.Array(Type.Object({ name: NonEmptyString }, { additionalProperties: false })),
    supported: Type.Boolean(),
    refusals: Type.Array(Type.String()),
    notes: Type.Array(Type.String()),
    alreadyInstalled: Type.Boolean(),
    expiresAt: NonEmptyString,
  },
  { additionalProperties: false },
);

/** Step 2 of install: `acceptedPermissions` must cover every `requiredPermissions` kind from preview. */
export const CommunityPluginsConfirmParamsSchema = Type.Object(
  {
    token: NonEmptyString,
    acceptedPermissions: Type.Array(CommunityPluginPermissionKindSchema),
  },
  { additionalProperties: false },
);

/** Freshly installed plugin record; `tools` is empty until the host loads it. */
export const CommunityPluginsConfirmResultSchema = InstalledCommunityPluginSchema;

/** Discards a staged preview before it is confirmed. */
export const CommunityPluginsCancelParamsSchema = Type.Object(
  { token: NonEmptyString },
  { additionalProperties: false },
);

/** `cancelled` is `false` (not an error) when the token was already gone. */
export const CommunityPluginsCancelResultSchema = Type.Object(
  { cancelled: Type.Boolean() },
  { additionalProperties: false },
);

/** Empty request payload for `communityPlugins.list`. */
export const CommunityPluginsListParamsSchema = Type.Object({}, { additionalProperties: false });

/** Installed plugins, each with live load status and registered tools. */
export const CommunityPluginsListResultSchema = Type.Object(
  { plugins: Type.Array(InstalledCommunityPluginSchema) },
  { additionalProperties: false },
);

/** Enable or disable an installed plugin without uninstalling it. */
export const CommunityPluginsSetEnabledParamsSchema = Type.Object(
  { id: NonEmptyString, enabled: Type.Boolean() },
  { additionalProperties: false },
);

export const CommunityPluginsSetEnabledResultSchema = Type.Object(
  { id: NonEmptyString, enabled: Type.Boolean() },
  { additionalProperties: false },
);

/** Uninstalls a plugin by id. */
export const CommunityPluginsRemoveParamsSchema = Type.Object(
  { id: NonEmptyString },
  { additionalProperties: false },
);

/** `removed` is `false` (not an error) when `id` was already not installed. */
export const CommunityPluginsRemoveResultSchema = Type.Object(
  { removed: Type.Boolean() },
  { additionalProperties: false },
);

/** Opts a plugin in/out for an agent denied community plugins by default (unrestricted, metre). */
export const CommunityPluginsSetAgentAccessParamsSchema = Type.Object(
  { id: NonEmptyString, agentId: NonEmptyString, allowed: Type.Boolean() },
  { additionalProperties: false },
);

export const CommunityPluginsSetAgentAccessResultSchema = Type.Object(
  { id: NonEmptyString, agentId: NonEmptyString, allowed: Type.Boolean() },
  { additionalProperties: false },
);

export { MARKET_SEARCH_LIMIT_DEFAULT as COMMUNITY_PLUGINS_MARKET_SEARCH_LIMIT_DEFAULT };
