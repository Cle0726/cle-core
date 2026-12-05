// Compatibility layer for tool-only DeepSeek Harness (dsh) plugins, pinned to
// dsh-v0.2.2-rc.5. See README.md for the supported scope.
export { DSH_PIN } from "./pin.js";
export {
  ALLOWED_SERVICES,
  DEFAULT_DENIED_AGENTS,
  categorizeService,
  isAgentAllowed,
} from "./policy.js";
export {
  inspectPluginPackage,
  requiredPermissionKinds,
  PERMISSION_KINDS,
  PERMISSION_LABEL,
  SHIMMED_MODULES,
  type PermissionKind,
  type PluginInspection,
} from "./inspect.js";
export { parseSource, describeResolved, SourceError, type ResolvedSource } from "./source.js";
export {
  CommunityPluginManager,
  CommunityPluginError,
  pluginIdFromPackageName,
  type InstallPreview,
  type InstalledPluginRecord,
} from "./manager.js";
export {
  loadPlugin,
  PluginRefusedError,
  type LoadedPlugin,
  type LoadedTool,
  type ToolCallOutcome,
} from "./runtime.js";
export { CommunityPluginHost, type ToolSummary, type LoadReport } from "./host.js";
export { formatInstallPreview, formatToolCatalog } from "./format.js";
export {
  searchMarketPlugins,
  VETTED_ENTRIES,
  type MarketEntry,
  type MarketSearchParams,
  type MarketSearchResult,
} from "./market.js";
