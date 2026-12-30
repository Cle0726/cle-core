import { afterEach, describe, expect, it } from "vitest";
import { openModelSetupWizard } from "./model-setup-wizard.ts";

afterEach(() => {
  document.body.replaceChildren();
});

async function openPicker(count: number, editing = false, preset = "custom") {
  const listHost = document.createElement("div");
  document.body.append(listHost);
  const models = Array.from({ length: count }, (_, index) => ({ id: "m" + index }));
  const calls: string[] = [];
  const wizard = openModelSetupWizard(
    {
      doc: document,
      win: window,
      listHost,
      presets: [{ id: preset, label: "Test" }],
      async call<T>(method: string) {
        calls.push(method);
        expect(method).toBe("pinkie.modelSetup.test");
        return { ok: true, models } as T;
      },
      onClose: () => {},
      onSaved: () => {
        throw new Error("unexpected save");
      },
    },
    editing
      ? {
          id: "demo",
          label: "Demo",
          preset,
          models: [...models.slice(0, 2), { id: "private", vision: true }],
        }
      : null,
  );
  if (!editing) {
    wizard.querySelector<HTMLButtonElement>(".pinkie-model-setup__preset")!.click();
    wizard.querySelector<HTMLInputElement>('input[type="password"]')!.value = "synthetic";
  }
  wizard.querySelector<HTMLButtonElement>(".pinkie-user-settings__button--primary")!.click();
  await Promise.resolve();
  const rows = () => [
    ...wizard.querySelectorAll<HTMLInputElement>(".pinkie-model-setup__model-pick input"),
  ];
  const manual = () => wizard.querySelector<HTMLInputElement>('input[placeholder*="回车添加"]')!;
  const add = (id: string, init: KeyboardEventInit = {}) => {
    const input = manual();
    input.focus();
    input.value = id;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true, ...init }));
  };
  const select = () => wizard.querySelector<HTMLSelectElement>("select")!;
  const everywhere = () =>
    wizard.querySelector<HTMLInputElement>(
      ".pinkie-model-setup__pick > .pinkie-model-setup__model input",
    )!;
  const filter = () => wizard.querySelector<HTMLInputElement>(".pinkie-model-setup__filter");
  return { rows, manual, add, select, everywhere, filter, calls };
}

describe("manual additions in the model setup wizard", () => {
  it.each([false, true])(
    "preserves the draft, filter and input focus (editing=%s)",
    async (editing) => {
      const { rows, manual, add, select, everywhere, filter, calls } = await openPicker(
        14,
        editing,
      );
      rows()[0]!.click();
      rows()[7]!.click();
      select().value = "m7";
      everywhere().click();
      filter()!.value = "7";
      filter()!.dispatchEvent(new Event("input"));
      const checked = rows().map((row) => row.checked);
      add("extra");
      expect(
        rows()
          .slice(0, 14)
          .map((row) => row.checked),
      ).toEqual(checked);
      expect(select().value).toBe("m7");
      expect(everywhere().checked).toBe(false);
      // 没单独设过模型的模式本来就跟着默认走；勾上只多换单独设过的（model-setup.mjs applyDefault）。
      expect(everywhere().parentElement?.textContent).toContain("单独设过模型的模式也一起换");
      expect(filter()?.value).toBe("7");
      expect(rows()[7]!.closest<HTMLElement>(".pinkie-model-setup__model")?.hidden).toBe(false);
      expect(rows()[14]!.closest<HTMLElement>(".pinkie-model-setup__model")?.hidden).toBe(true);
      expect(document.activeElement).toBe(manual());
      expect(manual().value).toBe("");
      expect(calls).toEqual(["pinkie.modelSetup.test"]);
    },
  );

  it("does not duplicate existing or newly typed model IDs", async () => {
    const { rows, add, select } = await openPicker(1);
    rows()[0]!.click();
    add(" m0 ");
    add(" extra ");
    add("extra");
    expect(rows().map((row) => row.value)).toEqual(["m0", "extra"]);
    expect(rows()[0]!.checked).toBe(false);
    expect(select().value).toBe("");
  });

  it("restores saved capabilities when an unlisted model is added back", async () => {
    const { add, rows } = await openPicker(1, true);
    add("private");
    const row = rows()[1]!;
    expect(row.checked).toBe(true);
    const vision = () =>
      rows()[1]!
        .closest(".pinkie-model-setup__model")!
        .querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(vision().getAttribute("aria-checked")).toBe("true");
    vision().click();
    add("second");
    expect(vision().getAttribute("aria-checked")).toBe("false");
  });

  it("ignores IME confirmations, blanks and non-Enter keys", async () => {
    const { rows, add } = await openPicker(1);
    add("pending", { isComposing: true });
    add("pending", { keyCode: 229 });
    add("unsubmitted", { key: "Tab" });
    add("   ");
    expect(rows()).toHaveLength(1);
  });

  it("makes search available at 13 rows without losing existing choices", async () => {
    const { filter, rows, add, select } = await openPicker(12);
    expect(filter()).toBeNull();
    add("extra");
    expect(filter()?.placeholder).toContain("13");
    const extra = rows()[12]!;
    if (!extra.checked) {
      extra.click();
    }
    select().value = "extra";
    expect(select().value).toBe("extra");
    add("next");
    expect(filter()?.placeholder).toContain("14");
    expect(select().value).toBe("extra");
    rows()[12]!.click();
    expect([...select().options].some((option) => option.value === "extra")).toBe(false);
  });

  it("keeps manual entry after an empty non-custom provider reply", async () => {
    const { rows, add, manual } = await openPicker(0, false, "no-list");
    add("first");
    expect(manual()).not.toBeNull();
    add("second");
    expect(rows().map((row) => row.value)).toEqual(["first", "second"]);
  });
});
