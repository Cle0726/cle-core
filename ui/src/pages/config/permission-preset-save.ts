// 17a settings-user: the Quick settings permission preset row saves on click, like the legacy
// 「碧琪能做什么」 card (super-pinkie ui/injections/laolao-settings-user.js savePreset /
// saveConfigPatch). The quick settings view has no Save/Apply button, so a preset staged only
// in the form would be lost.
//
// Save call, same as the legacy card: read a fresh config.get snapshot, merge the preset's
// changes into its source config, then config.apply { raw, baseHash } against that hash.
// Clicks are queued so two quick choices never race on the same base hash.

import {
  configFromSnapshot,
  isObject,
  presetChanges,
  resultNeedsRestart,
  type PresetId,
  type ConfigChange,
} from "./user-settings-rules.ts";

export type ConfigRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>;

function setPath(target: Record<string, unknown>, path: readonly string[], value: unknown) {
  let current = target;
  for (const key of path.slice(0, -1)) {
    if (!isObject(current[key])) {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }
  const last = path.at(-1);
  if (last === undefined) {
    return;
  }
  if (value === undefined) {
    delete current[last];
  } else {
    current[last] = value;
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error);
}

/** One preset save: config.get → merge presetChanges → config.apply. Throws on rejection. */
export async function savePermissionPreset(
  request: ConfigRequest,
  id: PresetId,
  extraParams: Record<string, unknown> = {},
): Promise<{ restartRequired: boolean }> {
  return saveSettingsPatch(request, (config) => presetChanges(id, config), extraParams);
}

/** Apply one explicit user edit against a fresh source snapshot; never overwrite unrelated fields. */
export async function saveSettingsPatch(
  request: ConfigRequest,
  changes: (config: Record<string, unknown>) => ConfigChange[],
  extraParams: Record<string, unknown> = {},
): Promise<{ restartRequired: boolean }> {
  const snapshot = await request("config.get", {});
  const config = configFromSnapshot(snapshot);
  const baseHash = isObject(snapshot) ? snapshot.hash : undefined;
  if (!config || typeof baseHash !== "string" || !baseHash.trim()) {
    throw new Error("Config hash missing; reload and retry.");
  }
  const next = structuredClone(config);
  for (const [path, value] of changes(config)) {
    setPath(next, path, value);
  }
  const result = await request("config.apply", {
    raw: JSON.stringify(next),
    baseHash,
    ...extraParams,
  });
  if (!isObject(result) || result.ok !== true) {
    throw new Error(
      String(
        (isObject(result) && (result.error ?? result.message)) ||
          "The gateway did not confirm this change.",
      ),
    );
  }
  return { restartRequired: resultNeedsRestart(result) };
}

/**
 * Optimistic highlight + queue for the preset row. While a save is in flight `pending` is the
 * clicked preset (shown as active); on failure it clears so the row falls back to the preset
 * that matches the real config (rollback) and `error` explains why.
 */
export class PermissionPresetSaver {
  pending: PresetId | null = null;
  error: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly onChange: () => void) {}

  /** The preset to highlight: the in-flight choice, else the one matching the config. */
  active(matching: PresetId | null): PresetId | null {
    return this.pending ?? matching;
  }

  select(
    id: PresetId,
    request: ConfigRequest | null,
    options: {
      extraParams?: () => Record<string, unknown>;
      afterSave?: () => Promise<unknown> | void;
    } = {},
  ): Promise<boolean> {
    this.pending = id;
    this.error = null;
    this.onChange();
    const run = this.queue.then(async () => {
      try {
        if (!request) {
          throw new Error("Gateway not connected.");
        }
        await savePermissionPreset(request, id, options.extraParams?.() ?? {});
        await options.afterSave?.();
        return true;
      } catch (error) {
        if (this.pending === id) {
          this.error = errorText(error);
        }
        return false;
      } finally {
        if (this.pending === id) {
          this.pending = null;
        }
        this.onChange();
      }
    });
    this.queue = run;
    return run;
  }
}
