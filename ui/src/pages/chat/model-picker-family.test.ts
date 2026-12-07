import { describe, expect, it } from "vitest";
import type { ModelCatalogEntry } from "../../api/types.ts";
import { applyChatModelOptionSelection } from "./components/chat-model-controls.ts";
import {
  familyForModelRef,
  familySliderStops,
  familyTierFor,
  findFoldedOptionIndex,
  foldChatModelOptions,
} from "./model-picker-family.ts";

const catalog: ModelCatalogEntry[] = [
  { id: "foo-low", name: "Foo Low", provider: "acme", reasoning: true },
  { id: "foo-high", name: "Foo High", provider: "acme", reasoning: true },
  { id: "bar", name: "Bar", provider: "acme", reasoning: true },
];
const options = catalog.map((entry) => ({
  value: `${entry.provider}/${entry.id}`,
  label: entry.name,
  provider: entry.provider,
}));

describe("model picker family folding", () => {
  it("folds effort variants into one option named after the family", () => {
    const folded = foldChatModelOptions(
      [{ value: "", label: "Default", provider: "acme" }, ...options],
      catalog,
    );
    expect(folded.map((option) => option.value)).toEqual(["", "acme/foo-low", "acme/bar"]);
    const family = folded[1];
    expect(family.label).toBe("Foo");
    expect(family.family?.canonical).toBe("foo-low");
    expect(family.sources).toEqual(["acme/foo-low", "acme/foo-high"]);
    expect(folded[2].family).toBeNull();
    expect(folded[2].label).toBe("Bar");
    expect(folded[0].sources).toEqual([""]);
  });

  it("finds the folded option a routed endpoint belongs to", () => {
    const folded = foldChatModelOptions(options, catalog);
    expect(findFoldedOptionIndex(folded, "acme/foo-high")).toBe(0);
    expect(findFoldedOptionIndex(folded, "ACME/Foo-High")).toBe(0);
    expect(findFoldedOptionIndex(folded, "acme/bar")).toBe(1);
    expect(findFoldedOptionIndex(folded, "acme/missing")).toBe(-1);
  });

  it("does not fold a lone model or models that only look like a family", () => {
    const lone: ModelCatalogEntry[] = [{ id: "solo-high", name: "Solo High", provider: "acme" }];
    expect(foldChatModelOptions(options.slice(2), catalog).map((option) => option.family)).toEqual([
      null,
    ]);
    expect(familyForModelRef(lone, "acme/solo-high")).toBeNull();
  });

  it("ignores variants of another provider", () => {
    const mixed: ModelCatalogEntry[] = [
      { id: "foo-low", name: "Foo Low", provider: "acme" },
      { id: "foo-high", name: "Foo High", provider: "other" },
    ];
    expect(familyForModelRef(mixed, "acme/foo-low")).toBeNull();
  });

  it("builds slider stops from endpoint levels, ordered by effort", () => {
    const family = familyForModelRef(catalog, "acme/foo-high");
    expect(familySliderStops(family, [])).toEqual([
      { value: "low", label: "Low" },
      { value: "high", label: "High" },
    ]);
    expect(familySliderStops(null, [])).toBeNull();
    // Every endpoint is fixed: native levels would promise tiers nothing delivers.
    expect(
      familySliderStops(family, [{ value: "medium", label: "Medium" }], (level) => `<${level}>`),
    ).toEqual([
      { value: "low", label: "<low>" },
      { value: "high", label: "<high>" },
    ]);
  });

  it("adds the native levels when the family has a flexible endpoint", () => {
    const flexible: ModelCatalogEntry[] = [
      { id: "baz-low", name: "Baz Low", provider: "acme", reasoning: true },
      { id: "baz-high", name: "Baz High", provider: "acme", reasoning: true },
      { id: "baz-tiered", name: "Baz Tiered", provider: "acme", reasoning: true },
    ];
    const family = familyForModelRef(flexible, "acme/baz-tiered");
    expect(family?.flexibleRoute).toBe("baz-tiered");
    expect(
      familySliderStops(family, [
        { value: "off", label: "Off" },
        { value: "medium", label: "Medium" },
      ])?.map((stop) => stop.value),
    ).toEqual(["off", "low", "medium", "high"]);
  });

  it("reads the tier from the fixed endpoint, not from the carried thinking value", () => {
    const family = familyForModelRef(catalog, "acme/foo-high")!;
    expect(
      familyTierFor({
        family,
        catalog,
        modelRef: "acme/foo-high",
        thinkingValue: "off",
        thinkingDefault: "",
      }),
    ).toBe("high");
    expect(
      familyTierFor({
        family,
        catalog,
        modelRef: "acme/foo-low",
        thinkingValue: "",
        thinkingDefault: "",
      }),
    ).toBe("low");
  });
});

describe("family routing through applyChatModelOptionSelection", () => {
  it("routes a family choice to the endpoint that carries the requested tier", () => {
    expect(
      applyChatModelOptionSelection({
        catalog,
        thinkingValue: "high",
        value: "acme/foo-low",
        family: "acme/foo-low",
      }),
    ).toEqual({ model: "acme/foo-high", thinkingValue: "off" });
    expect(
      applyChatModelOptionSelection({
        catalog,
        thinkingValue: "low",
        value: "acme/foo-high",
        family: "acme/foo-low",
      }),
    ).toEqual({ model: "acme/foo-low", thinkingValue: "off" });
  });

  it("uses the endpoint's implied tier when no level is carried", () => {
    expect(
      applyChatModelOptionSelection({
        catalog,
        thinkingValue: "",
        value: "acme/foo-low",
        family: "acme/foo-low",
      }).model,
    ).toBe("acme/foo-low");
  });

  it("keeps ordinary model selection untouched without a family", () => {
    expect(
      applyChatModelOptionSelection({ catalog, thinkingValue: "medium", value: "acme/bar" }),
    ).toEqual({ model: "acme/bar", thinkingValue: "medium" });
  });
});
