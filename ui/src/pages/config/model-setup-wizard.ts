// Model setup wizard migrated from super-pinkie's ui/injections/laolao-model-setup.js
// (K6-18 settings family, `openWizard` / `renderForm`): preset picker -> key form ->
// test connection -> pick models -> save. The pasted key only lives in the input
// field and the RPC params; nothing here stores or logs it.

import {
  modelDisplay,
  needsKey,
  plainError,
  presetRegionLabel,
  testParams,
  type ModelChoice,
  type Preset,
  type ProviderRow,
} from "./model-setup-helpers.ts";

export interface ModelSetupPreset extends Preset {
  readonly baseUrl?: string;
  readonly api?: string;
  readonly keyUrl?: string;
  readonly hint?: string;
  readonly placeholder?: string;
  readonly defaultModels?: readonly ModelChoice[];
  readonly custom?: boolean;
  /** Numbered help steps shown above the form. */
  readonly steps?: readonly string[];
}

export interface ModelSetupModelRow extends ModelChoice {
  readonly id: string;
  readonly name?: string;
  readonly vision?: boolean;
  readonly reasoning?: boolean;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
}

export interface ModelSetupProviderRow extends ProviderRow {
  readonly id: string;
  readonly label: string;
  readonly preset?: string;
  readonly presetId?: string;
  readonly api?: string;
  readonly baseUrl?: string;
  readonly enabled?: boolean;
  readonly keyLast4?: string;
  readonly models?: readonly ModelSetupModelRow[];
}

export interface ModelSetupListPayload {
  readonly needsSetup?: boolean;
  readonly defaultModel?: string;
  readonly presets?: readonly ModelSetupPreset[];
  readonly providers?: readonly ModelSetupProviderRow[];
  readonly managed?: readonly ModelSetupProviderRow[];
  readonly existing?: readonly ModelSetupProviderRow[];
}

export interface ModelSetupTestPayload {
  readonly ok?: boolean;
  readonly message?: string;
  readonly models?: readonly ModelChoice[];
  readonly recommended?: readonly string[];
}

export interface ModelSetupWizardDeps {
  readonly doc: Document;
  readonly win: Window;
  readonly listHost: HTMLElement;
  readonly presets: readonly ModelSetupPreset[];
  readonly call: <T>(
    method: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<T>;
  readonly onSaved: (data: ModelSetupListPayload, statusText: string) => void;
  readonly onClose: () => void;
  /** Latest list payload; decides whether the default-model select pre-picks a model.
   *  When absent the wizard behaves as during first-time setup. */
  readonly getData?: () => ModelSetupListPayload | null;
}

const BUTTON = "pinkie-user-settings__button";

type TestedModel = {
  id: string;
  name?: string | undefined;
  vision: boolean;
  meta?: unknown;
};

type PickRow = { rowEl: HTMLDivElement; check: HTMLInputElement };

function normalizeModels(models: readonly ModelChoice[]): TestedModel[] {
  return models.flatMap((model) => {
    if (!model.id) {
      return [];
    }
    const extra = model as ModelChoice & { vision?: unknown; meta?: unknown };
    return [{ id: model.id, name: model.name, vision: Boolean(extra.vision), meta: extra.meta }];
  });
}

export function openModelSetupWizard(
  deps: ModelSetupWizardDeps,
  editing: ModelSetupProviderRow | null = null,
): HTMLDivElement {
  const { doc } = deps;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    parent: Element | null,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    parent?.appendChild(node);
    return node;
  };

  const btn = (
    text: string,
    className: string,
    parent: Element,
    onClick: () => void,
  ): HTMLButtonElement => {
    const button = el("button", className, parent, text);
    button.type = "button";
    button.addEventListener("click", onClick);
    return button;
  };

  const visionSwitch = (
    label: string,
    on: boolean,
    onToggle: (next: boolean, node: HTMLButtonElement) => void,
  ): HTMLButtonElement => {
    const node = el("button", "pinkie-model-setup__switch", null);
    node.type = "button";
    node.setAttribute("role", "switch");
    node.setAttribute("aria-label", label);
    node.setAttribute("aria-checked", String(on));
    node.addEventListener("click", () => {
      onToggle(node.getAttribute("aria-checked") !== "true", node);
    });
    return node;
  };

  const wizard = el("div", "pinkie-model-setup__wizard", null);
  deps.listHost.after(wizard);

  const close = (): void => {
    wizard.remove();
    deps.onClose();
  };

  function renderPicker(): void {
    wizard.replaceChildren();
    el("div", "pinkie-model-setup__step", wizard, "第 1 步 · 选一家服务商");
    const grid = el("div", "pinkie-model-setup__grid", wizard);
    for (const item of deps.presets) {
      const card = btn("", "pinkie-model-setup__preset", grid, () => {
        renderForm(item, null);
      });
      el("span", "pinkie-model-setup__preset-name", card, item.label);
      el("span", "pinkie-model-setup__preset-tag", card, presetRegionLabel(item.region));
    }
    const foot = el("div", "pinkie-user-settings__actions", wizard);
    btn("取消", BUTTON, foot, close);
    if (typeof wizard.scrollIntoView === "function") {
      wizard.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  function renderForm(preset: ModelSetupPreset, editingRow: ModelSetupProviderRow | null): void {
    wizard.replaceChildren();
    el(
      "div",
      "pinkie-model-setup__step",
      wizard,
      editingRow ? `编辑 · ${editingRow.label}` : `第 2 步 · ${preset.label}`,
    );
    if (preset.steps?.length) {
      const help = el("div", "pinkie-model-setup__help", wizard);
      const ol = el("ol", "", help);
      for (const step of preset.steps) {
        el("li", "", ol, step);
      }
      if (preset.keyUrl) {
        const link = el("a", "pinkie-model-setup__link", help, "去拿密钥 ↗");
        link.href = preset.keyUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
    }

    const field = <T extends HTMLElement>(label: string, input: T): T => {
      const wrap = el("label", "pinkie-model-setup__field", wizard);
      el("span", "", wrap, label);
      wrap.appendChild(input);
      return input;
    };

    const name = field("名字（可不改）", el("input", "pinkie-model-setup__input", null));
    name.value = editingRow?.label || preset.label;
    name.maxLength = 40;

    let baseUrl: HTMLInputElement | null = null;
    if (preset.id === "custom" || editingRow) {
      baseUrl = field("接口地址", el("input", "pinkie-model-setup__input", null));
      baseUrl.placeholder = "https://…/v1";
      baseUrl.value = editingRow?.baseUrl || preset.baseUrl || "";
      baseUrl.spellcheck = false;
    }

    const key = field(
      editingRow ? "密钥（不改就留空）" : "密钥",
      el("input", "pinkie-model-setup__input", null),
    );
    key.type = "password";
    key.autocomplete = "off";
    key.spellcheck = false;
    key.placeholder = editingRow
      ? `现在的密钥 ${editingRow.keyTail || ""}`
      : "把复制的密钥粘贴到这里";

    const actions = el("div", "pinkie-user-settings__actions", wizard);
    const testButton = btn("测试连接", `${BUTTON} ${BUTTON}--primary`, actions, () => {
      void runTest();
    });
    btn("返回", BUTTON, actions, () => {
      if (editingRow) {
        close();
        return;
      }
      renderPicker();
    });

    const result = el("p", "pinkie-model-setup__result", wizard);
    result.hidden = true;
    const pick = el("div", "pinkie-model-setup__pick", wizard);
    pick.hidden = true;

    const show = (text: string, tone: string): void => {
      result.textContent = text;
      result.dataset.tone = tone;
      result.hidden = !text;
    };

    const params = (): Record<string, unknown> =>
      testParams({
        presetId: preset.id,
        apiKey: key.value,
        ...(editingRow ? { providerId: editingRow.id } : {}),
        ...(baseUrl?.value ? { baseUrl: baseUrl.value } : {}),
      });

    const visionState = new Map<string, boolean>();

    async function runTest(): Promise<void> {
      if (needsKey({ presetId: preset.id, apiKey: key.value }, Boolean(editingRow))) {
        show("先粘贴密钥。", "error");
        key.focus();
        return;
      }
      testButton.disabled = true;
      show("正在连接…", "");
      try {
        const res = await deps.call<ModelSetupTestPayload>(
          "pinkie.modelSetup.test",
          params(),
          45_000,
        );
        if (!res.ok) {
          show(res.message ?? "", "error");
          pick.hidden = true;
          return;
        }
        visionState.clear();
        show(res.message ?? "", "success");
        renderPick(res);
      } catch (error: unknown) {
        show(plainError(error), "error");
      } finally {
        testButton.disabled = false;
      }
    }

    function renderPick(res: ModelSetupTestPayload): void {
      pick.replaceChildren();
      pick.hidden = false;
      el("div", "pinkie-model-setup__step", pick, "第 3 步 · 勾选要用的模型");

      const existingById = new Map(
        (editingRow?.models ?? []).map((model) => [model.id, model] as const),
      );
      const already = new Set(existingById.keys());
      const recommendedIds = res.recommended ?? [];
      const recommended = new Set(recommendedIds);
      const tested = normalizeModels(res.models ?? []);
      const all: TestedModel[] = tested.length
        ? tested
        : recommendedIds.map((id) => ({ id, name: id, vision: false }));
      all.sort((a, b) => Number(recommended.has(b.id)) - Number(recommended.has(a.id)));

      const box = el("div", "pinkie-model-setup__models", pick);
      const rows: PickRow[] = [];
      let filter: HTMLInputElement | null = null;
      const applyFilter = (): void => {
        const q = (filter?.value ?? "").trim().toLowerCase();
        for (const row of rows) {
          row.rowEl.hidden = Boolean(q) && !row.check.value.toLowerCase().includes(q);
        }
      };
      const syncFilter = (): void => {
        if (all.length <= 12) {
          return;
        }
        if (!filter) {
          filter = el("input", "pinkie-model-setup__input pinkie-model-setup__filter", null);
          box.before(filter);
          filter.addEventListener("input", applyFilter);
        }
        filter.placeholder = `搜索 ${all.length} 个模型`;
        applyFilter();
      };

      const appendModel = (model: TestedModel): void => {
        if (!visionState.has(model.id)) {
          const prev = existingById.get(model.id);
          visionState.set(model.id, prev ? Boolean(prev.vision) : model.vision);
        }
        const rowEl = el("div", "pinkie-model-setup__model", box);
        const label = el("label", "pinkie-model-setup__model-pick", rowEl);
        const check = el("input", "", label);
        check.type = "checkbox";
        check.value = model.id;
        check.checked = already.size
          ? already.has(model.id)
          : recommended.has(model.id) || (!recommended.size && rows.length < 3);
        const display = modelDisplay(model);
        el("span", "", label, display !== model.id ? `${display}（${model.id}）` : model.id);
        if (recommended.has(model.id)) {
          el("span", "pinkie-model-setup__badge", label, "推荐");
        }
        const visWrap = el("div", "pinkie-model-setup__model-vision", rowEl);
        el("span", "pinkie-model-setup__cap-label", visWrap, "能看图片");
        const visSwitch = visionSwitch(
          `${model.id} 能看图片`,
          Boolean(visionState.get(model.id)),
          (next, node) => {
            visionState.set(model.id, next);
            node.setAttribute("aria-checked", String(next));
          },
        );
        visWrap.appendChild(visSwitch);
        check.addEventListener("change", syncDefault);
        rows.push({ rowEl, check });
      };
      for (const model of all) {
        appendModel(model);
      }
      syncFilter();

      if (preset.id === "custom" || !all.length) {
        const manual = el("input", "pinkie-model-setup__input", pick);
        manual.placeholder = "列表里没有？手动填模型名，回车添加";
        manual.addEventListener("keydown", (event) => {
          const value = manual.value.trim();
          // WebKit can confirm composition with Enter and 229 after isComposing clears.
          if (
            event.key !== "Enter" ||
            event.isComposing ||
            Reflect.get(event, "keyCode") === 229 ||
            !value
          ) {
            return;
          }
          event.preventDefault();
          if (all.some((model) => model.id === value)) {
            return;
          }
          // Keep the live draft, including explicit opt-outs and the focused input.
          const model = { id: value, name: value, vision: false };
          all.push(model);
          appendModel(model);
          manual.value = "";
          syncFilter();
          syncDefault();
        });
      }

      const defRow = el("label", "pinkie-model-setup__field", pick);
      el("span", "", defRow, "默认模型");
      const select = el("select", "pinkie-model-setup__input", defRow);
      const everywhereRow = el("label", "pinkie-model-setup__model", pick);
      const everywhere = el("input", "", everywhereRow);
      everywhere.type = "checkbox";
      everywhere.checked = true;
      el(
        "span",
        "",
        everywhereRow,
        "单独设过模型的模式也一起换，无限制模式除外（之后可在模型匣里单独换）",
      );

      function syncDefault(): void {
        const keep = select.value;
        select.replaceChildren();
        el("option", "", select, "不改默认模型").value = "";
        for (const row of rows.filter((r) => r.check.checked)) {
          el("option", "", select, row.check.value).value = row.check.value;
        }
        if ([...select.options].some((option) => option.value === keep)) {
          select.value = keep;
          return;
        }
        const data = deps.getData?.() ?? null;
        const pickFirst = !data || Boolean(data.needsSetup) || !data.defaultModel;
        select.value = pickFirst ? (rows.find((r) => r.check.checked)?.check.value ?? "") : "";
      }
      syncDefault();

      const saveRow = el("div", "pinkie-user-settings__actions", pick);
      const save = btn("保存", `${BUTTON} ${BUTTON}--primary`, saveRow, () => {
        void runSave();
      });

      async function runSave(): Promise<void> {
        const models = rows
          .filter((row) => row.check.checked)
          .map((row) => {
            const found = all.find((model) => model.id === row.check.value);
            const item: { id: string; name?: string; vision: boolean; meta?: unknown } = {
              id: row.check.value,
              name: found?.name,
              vision: Boolean(visionState.get(row.check.value)),
            };
            if (found?.meta) {
              item.meta = found.meta;
            }
            return item;
          });
        if (!models.length) {
          show("至少勾选一个模型。", "error");
          return;
        }
        save.disabled = true;
        const chosen = select.value;
        try {
          if (chosen) {
            show(`正在用「${chosen}」试说一句话…`, "");
            const probe = await deps.call<ModelSetupTestPayload>(
              "pinkie.modelSetup.test",
              { ...params(), model: chosen },
              60_000,
            );
            if (!probe.ok) {
              show(probe.message ?? "", "error");
              return;
            }
          }
          const data = await deps.call<ModelSetupListPayload>(
            "pinkie.modelSetup.save",
            {
              ...params(),
              label: name.value,
              models,
              defaultModel: chosen || undefined,
              everywhere: everywhere.checked,
            },
            30_000,
          );
          key.value = "";
          const statusText = chosen
            ? `已保存，默认模型换成了 ${chosen}。在模型匣里也能看到。`
            : "已保存。在模型匣里能看到新加的模型。";
          deps.onSaved(data, statusText);
          close();
          deps.win.dispatchEvent(new CustomEvent("pinkie:models-changed"));
        } catch (error: unknown) {
          show(plainError(error), "error");
        } finally {
          save.disabled = false;
        }
      }
    }

    key.focus();
  }

  const editingPresetId = editing?.preset ?? editing?.presetId;
  const preset = editing ? deps.presets.find((item) => item.id === editingPresetId) : undefined;
  if (preset) {
    renderForm(preset, editing);
  } else {
    renderPicker();
  }
  return wizard;
}
