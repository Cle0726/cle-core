// Defines config types for the dsh-compat community (tool-only DeepSeek Harness
// plugin) system. See packages/dsh-compat/README.md for what this gates.
export type CommunityPluginsConfig = {
  /** Enable or disable the community plugin system globally (default: false). */
  enabled?: boolean;
  /** Optional plugin id allowlist; when set, only listed plugins are eligible to load. */
  allow?: string[];
  /** Optional plugin id denylist; blocked even if allow includes them. */
  deny?: string[];
};
