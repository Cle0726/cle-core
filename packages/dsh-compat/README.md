# @openclaw/dsh-compat

Compatibility layer that lets a narrow class of **tool-only DeepSeek Harness
(dsh) plugins** run inside C.le., without installing dsh or any of its
dependencies. Pinned to `dsh-v0.2.2-rc.5` (commit
`9c2670d3bce5275e0d1610272958121af87787bb`) — see `src/pin.ts`. The layer
does not track newer dsh releases unless a new plan says so.

## What it supports

Only plugins that register tools through `ctx.tools.register()` and inject
nothing beyond the four services this layer stands in for:

| Service       | What the layer provides                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `tools`       | A real Cordis `tools` service; registered tools become callable.                                             |
| `credentials` | A plugin-scoped credential store (user-provided values only — no host keys, no `process.env`).               |
| `fs`          | File access confined to the plugin's own data folder, plus the calling agent's workspace during a tool call. |
| `web`         | A search/fetch provider registry (empty until a provider is registered).                                     |

Everything else is refused, both at **install-time inspection** (static
source scan, nothing is run) and again at **load-time** (the plugin's real
Cordis `inject` declaration is checked): plugins that hook the agent loop,
system prompt, sessions, or any UI surface, or that declare `inject` outside
the four services above. The refusal reason names the offending service or
event and is shown to the user, not silently dropped.

Two agent presets — `unrestricted` and `metre` — never see community
plugins by default even after a tool-class plugin installs cleanly; a plugin
must be opted in per-agent (`CommunityPluginManager.setAgentAccess`).

## Install flow

Installing is always two explicit steps — there is no implicit or automatic
install:

1. **`CommunityPluginManager.preview(sourceSpec)`** — downloads the plugin
   into a staging folder and statically inspects it (file list with
   sha256 per file, required/optional services, host events listened to,
   flagged permissions: credentials / filesystem / network / exec). Nothing
   from the plugin runs. The preview expires after 30 minutes
   (`PREVIEW_TTL_MS`) and stale staging folders are swept on the next call.
2. **`CommunityPluginManager.confirm(token, { acceptedPermissions })`** —
   only proceeds if the caller's `acceptedPermissions` cover every
   permission kind the preview flagged. Re-hashes every file against what
   the preview showed (if anything in staging changed since preview, the
   install is refused) and moves the plugin into
   `<stateDir>/community-plugins/plugins/<id>/`.

There is **no update operation**: installing a new version is remove, then a
fresh `preview`/`confirm` of the new version (so the user reviews it again).

Sources are pinned, never "latest": a GitHub source resolves to a full commit
SHA at preview time and that SHA is what gets installed; an npm source
resolves to one exact version, and the downloaded tarball's sha512 is
checked against what npm's registry reports before anything is extracted.

```
preview(spec) → user reviews inspection + permissions → confirm(token, consent)
                                                              │
                                                     plugin now installed,
                                                     enabled, not yet loaded
```

## Running an installed plugin

`CommunityPluginHost` loads every installed, enabled plugin whose files
still match what was approved at install time (`verifyIntegrity`) into its
own embedded Cordis root (`runtime.ts`'s `loadPlugin`), so one plugin's
failure or service never touches another's. A plugin whose files changed
since install is disabled with a reason, not silently skipped.

The host's `call(toolId, args, { agentId })` is the dispatcher: `toolId` is
`<plugin id>/<tool name>`, it checks the calling agent is allowed to use
that plugin (`isAgentAllowed` — see the `unrestricted`/`metre` note above),
and otherwise runs the tool's own `execute`, validating its declared output
schema before returning. Tool calls are timeboxed and abortable; results are
truncated at 100,000 characters.

Each plugin's dsh module imports (`@deepseek-ai/cordis`,
`@deepseek-ai/schemastery`, `@deepseek-ai/dsh-tools`) resolve to this
package's vendored copies through generated shim packages written into the
plugin's own `node_modules/` (`modules.ts`) — nothing is installed from a
registry, and every loaded plugin shares one Cordis instance with the host,
which Cordis itself requires.

## Gateway interface

The methods the Control UI (market page, detail/confirm page, installed-plugin
manager) calls against this layer. All follow the repo's existing gateway
conventions: params/results are TypeBox schemas under
`packages/gateway-protocol/src/schema/`, validated with `assertValidParams`,
errors use `errorShape(ErrorCodes.*, message)`. None are `controlPlaneWrite`
(they touch `<stateDir>/community-plugins/`, not `config.json`) — same as
`skills.install`.

| Method                            | Scope            |
| --------------------------------- | ---------------- |
| `communityPlugins.status`         | `operator.read`  |
| `communityPlugins.market.search`  | `operator.read`  |
| `communityPlugins.preview`        | `operator.admin` |
| `communityPlugins.confirm`        | `operator.admin` |
| `communityPlugins.cancel`         | `operator.admin` |
| `communityPlugins.list`           | `operator.read`  |
| `communityPlugins.setEnabled`     | `operator.admin` |
| `communityPlugins.remove`         | `operator.admin` |
| `communityPlugins.setAgentAccess` | `operator.admin` |

### `communityPlugins.status`

Whether the system is reachable at all; the market/detail pages gate on this
before calling anything else.

- **Params:** none.
- **Returns:** `{ enabled: boolean; allow: string[] | null; deny: string[] | null; installedCount: number }` — mirrors `communityPlugins.{enabled,allow,deny}` from config, plus `installedCount` from the registry. `allow`/`deny` are `null` when unset (no restriction), not `[]`.
- **Errors:** none beyond the generic transport ones.

### `communityPlugins.market.search`

Backs the market page's list + search box. Merges the maintained list of
vetted sample plugins with a live GitHub `topic:dsh-plugin` search; every
entry already carries a compatibility verdict (from a cached `preview`-style
inspection), so the market page never has to call `preview` itself just to
render the list.

- **Params:** `{ query?: string; limit?: number }` (`limit` 1–100, default 30).
- **Returns:** `{ results: Array<{ sourceSpec: string; owner: string; repo: string; name: string; description?: string; stars: number; version?: string; compatible: boolean; incompatibleReason?: string }> }`. `sourceSpec` is what the detail page passes straight into `communityPlugins.preview`. `incompatibleReason` is set (and the item is not installable) when `compatible` is `false` — e.g. the plugin injects a service or event outside the four this layer provides.
- **Errors:** `INVALID_REQUEST` (bad `query`/`limit`); `UNAVAILABLE` (GitHub search unreachable — cached/vetted entries are still returned in that case, with a `degraded: true` flag alongside `results`).

### `communityPlugins.preview`

Backs both the detail page (what a plugin would register, what permissions
it needs, why it's refused if it is) and the first half of install. Thin
wrapper over `CommunityPluginManager.preview`.

- **Params:** `{ sourceSpec: string }` — a `github:owner/repo[@ref][/subdir]` or `npm:name[@version]` string, typically copied from a search result's `sourceSpec`.
- **Returns:** `{ token: string; id: string; sourceSpec: string; packageName: string; version: string; description: string; license: string; entry: string; files: Array<{ path: string; size: number; sha256: string }>; requiredServices: string[]; optionalServices: string[]; hostEvents: string[]; permissions: Record<"credentials"|"filesystem"|"network"|"exec", Array<{ file: string; line: number; text: string }>>; requiredPermissions: Array<"credentials"|"filesystem"|"network"|"exec">; tools: Array<{ name: string }>; supported: boolean; refusals: string[]; notes: string[]; alreadyInstalled: boolean; expiresAt: string }`. When `supported` is `false` (or `alreadyInstalled` is `true`), `token` is `""` — the detail page shows the refusal reasons from `refusals` and must not offer a confirm button. Otherwise the confirm button sends `token` + the permission kinds the user ticked (which must cover all of `requiredPermissions`) to `confirm`. `token` expires at `expiresAt` (30 minutes out); an expired token must be re-previewed. `tools` is a static, complete preview of the tool names the plugin would register, read without running it; it is empty whenever `supported` is `false` — including the one case where every other check passes but a registration's name could not be read as a literal (a variable, a call, an interpolated template), which this layer refuses outright rather than installing a plugin it cannot name the tools of.
- **Errors:** `INVALID_REQUEST` (malformed `sourceSpec`, or `communityPlugins.enabled` is `false` — the global switch gates this method specifically, since it is the one that starts a new install; it does not block `list`/`setEnabled`/`remove` on plugins already installed); `UNAVAILABLE` (download/network failure, registry lookup failure).

### `communityPlugins.confirm`

Second half of install. Thin wrapper over `CommunityPluginManager.confirm`.

- **Params:** `{ token: string; acceptedPermissions: Array<"credentials"|"filesystem"|"network"|"exec"> }`.
- **Returns:** the installed-plugin record: `{ id: string; packageName: string; version: string; license: string; description: string; sourceSpec: string; installedAt: string; enabled: true; acceptedPermissions: string[]; allowAgents: string[]; tools: [] }` (`tools` is empty until the host loads it at least once; poll `communityPlugins.list`).
- **Errors:** `INVALID_REQUEST` — bad/expired/unknown token, files changed since preview, already installed, or `acceptedPermissions` missing one of `requiredPermissions` (message names which); `UNAVAILABLE` (download/registry failure during re-verification).

### `communityPlugins.cancel`

Discards a preview the user backed out of before it expires, so its staging
folder is freed immediately instead of waiting for the next sweep.

- **Params:** `{ token: string }`.
- **Returns:** `{ cancelled: boolean }` (`false` if the token was already gone/expired — not an error).
- **Errors:** none beyond the generic transport ones.

### `communityPlugins.list`

Backs the installed-plugins manager (enable/disable/uninstall page). Merges
the registry with live host state.

- **Params:** none.
- **Returns:** `{ plugins: Array<{ id: string; packageName: string; version: string; description: string; license: string; sourceSpec: string; installedAt: string; enabled: boolean; acceptedPermissions: string[]; allowAgents: string[]; tools: Array<{ name: string; description: string }>; status: "ready" | "disabled" | "error"; statusReason?: string }> }`. `status` is `"disabled"` when `enabled` is `false`; `"error"` (with `statusReason`) when enabled but the host's last load attempt failed or files no longer match what was approved; otherwise `"ready"`.
- **Errors:** none beyond the generic transport ones.

### `communityPlugins.setEnabled`

- **Params:** `{ id: string; enabled: boolean }`.
- **Returns:** `{ id: string; enabled: boolean }`.
- **Errors:** `INVALID_REQUEST` (unknown `id`).

### `communityPlugins.remove`

Uninstall. No confirmation step at this layer — the Control UI must ask the
user before calling it.

- **Params:** `{ id: string }`.
- **Returns:** `{ removed: boolean }` (`false` if `id` was already not installed — not an error).
- **Errors:** none beyond the generic transport ones.

### `communityPlugins.setAgentAccess`

Opts a plugin in (or back out) for the `unrestricted`/`metre` presets, which
are denied by default (see above). Exposed for completeness; the MVP market
/ detail / manager pages do not need to call it.

- **Params:** `{ id: string; agentId: string; allowed: boolean }`.
- **Returns:** `{ id: string; agentId: string; allowed: boolean }`.
- **Errors:** `INVALID_REQUEST` (unknown `id`; or `agentId` is not `unrestricted`/`metre` — only those two ever need the opt-in).

## Vendored third-party code

`src/vendor/` embeds dsh's own vendored copies of `cordis`, `cosmokit` and
`schemastery` (all MIT, by Shigma), plus three of dsh's own internal
packages (`dsh-error`, `dsh-tools`, `dsh-util-values`, also MIT). All six
are copied byte-for-byte from the pinned dsh commit — see
[VENDOR.md](./VENDOR.md) for exact source paths and the upgrade procedure, and
the repository root's `THIRD_PARTY_NOTICES.md` for the license text. Two
files in `src/vendor/` are **not** vendored — `dsh-tools/dsh-llm-types.ts`
and `standard-schema.ts` — they're small type/value stand-ins this repo
wrote itself to satisfy what the vendored sources import; their headers say
so.

## Testing

```bash
node scripts/test-projects.mjs packages/dsh-compat/src/inspect.test.ts packages/dsh-compat/src/manager.test.ts packages/dsh-compat/src/runtime.test.ts
```

(There is no `test` script in this package's own `package.json` — the
repository runs Vitest through its own `scripts/test-projects.mjs` runner,
not `pnpm --filter <pkg> test`.)
