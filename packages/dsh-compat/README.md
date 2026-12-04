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

## Vendored third-party code

`src/vendor/` embeds dsh's own vendored copies of `cordis`, `cosmokit` and
`schemastery` (all MIT, by Shigma), plus three of dsh's own internal
packages (`dsh-error`, `dsh-tools`, `dsh-util-values`, also MIT). All six
are copied byte-for-byte from the pinned dsh commit — see
`src/vendor/VENDOR.md` for exact source paths and the upgrade procedure, and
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
