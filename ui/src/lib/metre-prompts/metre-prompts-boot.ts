/** Existing prompt data contract for the deferred legacy Metre home. */
import { METRE_PROMPTS_DATA, type MetrePromptsData } from "./metre-prompts.ts";

const KEY = "LaolaoMetrePrompts";

export function installMetrePrompts(
  target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
): MetrePromptsData | null {
  if (Object.hasOwn(target, KEY)) {
    return null;
  }
  // Separate mutable data, as in the injection; never let a legacy reader
  // change the native home prompt source. A late legacy script may assign it.
  const bridge = structuredClone(METRE_PROMPTS_DATA);
  Object.defineProperty(target, KEY, {
    value: bridge,
    writable: true,
    configurable: true,
    enumerable: true,
  });
  return bridge;
}
