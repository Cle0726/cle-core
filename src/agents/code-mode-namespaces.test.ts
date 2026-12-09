/** Tests code-mode namespace registry: validation, duplicate detection, ordering and per-plugin cleanup. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearCodeModeNamespacesForPlugin,
  clearCodeModeNamespacesForTest,
  listCodeModeNamespaces,
  registerCodeModeNamespaceForPlugin,
  type CodeModeNamespaceRegistration,
} from "./code-mode-namespaces.js";

function reg(
  id: string,
  globalName: string,
  extra: Partial<CodeModeNamespaceRegistration> = {},
): CodeModeNamespaceRegistration {
  return {
    id,
    globalName,
    requiredToolNames: ["tool"],
    createScope: () => ({}),
    ...extra,
  };
}

describe("code-mode namespace registry", () => {
  beforeEach(() => clearCodeModeNamespacesForTest());
  afterEach(() => clearCodeModeNamespacesForTest());

  it("registers a namespace and attaches the trimmed plugin id", () => {
    registerCodeModeNamespaceForPlugin(" plug-a ", reg(" ns1 ", "nsOne"));
    const list = listCodeModeNamespaces();
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe("ns1");
    expect(list[0]?.pluginId).toBe("plug-a");
    expect(list[0]?.globalName).toBe("nsOne");
  });

  it("lists namespaces sorted by id", () => {
    registerCodeModeNamespaceForPlugin("p", reg("zeta", "zetaNs"));
    registerCodeModeNamespaceForPlugin("p", reg("alpha", "alphaNs"));
    registerCodeModeNamespaceForPlugin("p", reg("mid", "midNs"));
    expect(listCodeModeNamespaces().map((n) => n.id)).toEqual(["alpha", "mid", "zeta"]);
  });

  it("rejects empty id and empty plugin id", () => {
    expect(() => registerCodeModeNamespaceForPlugin("p", reg("  ", "emptyIdNs"))).toThrow(
      /id must be non-empty/,
    );
    expect(() => registerCodeModeNamespaceForPlugin("  ", reg("x", "emptyPluginNs"))).toThrow(
      /pluginId must be non-empty/,
    );
  });

  it("rejects an empty requiredToolNames list", () => {
    expect(() =>
      registerCodeModeNamespaceForPlugin("p", reg("e", "emptyToolsNs", { requiredToolNames: [] })),
    ).toThrow(/at least one tool name/);
  });

  it("rejects a non-function createScope", () => {
    const bad = reg("bad", "badScopeNs", {
      createScope: undefined as unknown as CodeModeNamespaceRegistration["createScope"],
    });
    expect(() => registerCodeModeNamespaceForPlugin("p", bad)).toThrow(/createScope/);
  });

  it("rejects globalNames that collide with existing globals or the openclaw prefix", () => {
    expect(() => registerCodeModeNamespaceForPlugin("p", reg("a", "process"))).toThrow();
    expect(() => registerCodeModeNamespaceForPlugin("p", reg("b", "__openclawThing"))).toThrow(
      /reserved/,
    );
    expect(listCodeModeNamespaces()).toEqual([]);
  });

  it("rejects duplicate ids and duplicate global names", () => {
    registerCodeModeNamespaceForPlugin("p", reg("dup", "dupNs"));
    expect(() => registerCodeModeNamespaceForPlugin("q", reg("dup", "otherNs"))).toThrow(
      /already registered/,
    );
    expect(() => registerCodeModeNamespaceForPlugin("q", reg("other", "dupNs"))).toThrow(
      /globalName "dupNs" is already registered by "dup"/,
    );
    expect(listCodeModeNamespaces()).toHaveLength(1);
  });

  it("clears only the namespaces owned by the given plugin", () => {
    registerCodeModeNamespaceForPlugin("a", reg("a1", "aOneNs"));
    registerCodeModeNamespaceForPlugin("a", reg("a2", "aTwoNs"));
    registerCodeModeNamespaceForPlugin("b", reg("b1", "bOneNs"));
    clearCodeModeNamespacesForPlugin(" a ");
    expect(listCodeModeNamespaces().map((n) => n.id)).toEqual(["b1"]);
    clearCodeModeNamespacesForPlugin("missing");
    expect(listCodeModeNamespaces()).toHaveLength(1);
  });
});
