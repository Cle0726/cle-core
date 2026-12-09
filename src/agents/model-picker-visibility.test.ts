import { describe, expect, it } from "vitest";
import {
  createModelPickerVisibleProviderPredicate,
  isRetiredModelPickerProvider,
} from "./model-picker-visibility.js";

describe("isRetiredModelPickerProvider", () => {
  it("flags retired codex provider ids, case-insensitively", () => {
    expect(isRetiredModelPickerProvider("codex")).toBe(true);
    expect(isRetiredModelPickerProvider("Codex-CLI")).toBe(true);
  });

  it("keeps real providers visible", () => {
    expect(isRetiredModelPickerProvider("openai")).toBe(false);
  });
});

describe("createModelPickerVisibleProviderPredicate", () => {
  it("hides retired providers and shows ordinary ones", () => {
    const visible = createModelPickerVisibleProviderPredicate({ env: {} });
    expect(visible("codex")).toBe(false);
    expect(visible("codex-cli")).toBe(false);
    expect(visible("anthropic")).toBe(true);
  });
});
