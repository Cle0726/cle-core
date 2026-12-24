// Native port of super-pinkie's ui/injections/laolao-model-setup.js (K6-18 settings family):
// the 「模型服务」 card in settings plus the main-screen guide shown when no model is usable.
// Backend: services/mode-architecture/model-setup.mjs (pinkie.modelSetup.*).
// A key only appears once, in the wizard input, and goes straight to the local gateway;
// afterwards the card only ever shows its last four characters.

import {
  bindDocumentReadLifecycle,
  isUnsupportedBackgroundRead,
} from "../../lib/document-read-lifecycle.ts";
import { putPageIcon } from "../../lib/icons-page-tools.ts";
import {
  capabilityBusyText,
  capabilityText,
  formatTokens,
  modelDisplay,
  plainError,
  providerMeta,
} from "./model-setup-helpers.ts";
import {
  openModelSetupWizard,
  type ModelSetupListPayload,
  type ModelSetupModelRow,
  type ModelSetupPreset,
  type ModelSetupProviderRow,
} from "./model-setup-wizard.ts";

const SETUP_KEY = "__pinkieModelSetup";
const SIDEBAR_KEY = "__laolaoSidebar";
const FOCUS_FLAG = "pinkie-model-setup-focus";
const DISMISS_FLAG = "pinkie-model-setup-later";
const B = "pinkie-user-settings__button";
const CONTEXT_PRESETS: ReadonlyArray<readonly [string, number]> = [
  ["64K", 64000],
  ["128K", 128000],
  ["200K", 200000],
  ["1M", 1000000],
];

export interface PinkieModelSetupApi {
  mount(parent: HTMLElement, before?: Node | null): HTMLElement;
  refresh(): Promise<void>;
  openSettings(): void;
  checkGuide(attempt?: number): Promise<void>;
}

export interface ModelSetupBootHandle {
  readonly api: PinkieModelSetupApi | null;
  dispose(): void;
}

export type ModelSetupBootRoot = Record<string, unknown> & {
  document?: Document;
  location?: Location;
  sessionStorage?: Storage;
  confirm?: (message?: string) => boolean;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  dispatchEvent?: (event: Event) => boolean;
};

type GwRequest = <T = unknown>(
  method: string,
  params: Record<string, unknown>,
  timeout: number,
) => Promise<T>;

type CapabilityPatch = {
  vision?: boolean;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
};

type SaveOptions = {
  busyText?: string;
  doneText?: string | ((data: ModelSetupListPayload | null) => string);
  disableNode?: HTMLButtonElement | null;
};

type TimeoutId = ReturnType<typeof setTimeout>;
type IntervalId = ReturnType<typeof setInterval>;

/** Both list shapes are accepted: `providers` (one combined list) or
 *  `managed` + `existing` (rows this card owns vs. rows already on the machine). */
function providerRows(data: ModelSetupListPayload | null): ModelSetupProviderRow[] {
  if (!data) {
    return [];
  }
  if (Array.isArray(data.providers)) {
    return data.providers;
  }
  const managed = Array.isArray(data.managed)
    ? data.managed.map((row) => ({ ...row, managed: true }))
    : [];
  const existing = Array.isArray(data.existing)
    ? data.existing.map((row) => ({ ...row, managed: false }))
    : [];
  return [...managed, ...existing];
}

export function installModelSetup(
  root: ModelSetupBootRoot = globalThis as unknown as ModelSetupBootRoot,
): ModelSetupBootHandle | null {
  const doc = root.document;
  if (!doc) {
    return null;
  }

  let api: PinkieModelSetupApi | null = null;
  let disposed = false;
  let guide: HTMLElement | null = null;
  let guideLifecycle: ReturnType<typeof bindDocumentReadLifecycle> | undefined;
  const timeouts = new Set<TimeoutId>();
  const intervals = new Set<IntervalId>();

  const state = {
    card: null as HTMLElement | null,
    list: null as HTMLElement | null,
    wizard: null as HTMLElement | null,
    status: null as HTMLElement | null,
    presets: [] as ModelSetupPreset[],
    data: null as ModelSetupListPayload | null,
    openCaps: new Set<string>(),
    openModelParams: new Set<string>(),
    capFilters: new Map<string, string>(),
    capScrolls: new Map<string, number>(),
  };

  function later(fn: () => void, ms: number): void {
    if (disposed) {
      return;
    }
    const schedule = root.setTimeout ?? globalThis.setTimeout;
    const id: TimeoutId = schedule(() => {
      timeouts.delete(id);
      if (!disposed) {
        fn();
      }
    }, ms);
    timeouts.add(id);
  }

  function every(fn: () => boolean, ms: number): void {
    if (disposed) {
      return;
    }
    const schedule = root.setInterval ?? globalThis.setInterval;
    const stop = root.clearInterval ?? globalThis.clearInterval;
    const id: IntervalId = schedule(() => {
      if (disposed || fn()) {
        stop(id);
        intervals.delete(id);
      }
    }, ms);
    intervals.add(id);
  }

  function rpc(): GwRequest | undefined {
    const sidebar = root[SIDEBAR_KEY] as { gwRequest?: unknown } | null | undefined;
    const request = sidebar?.gwRequest;
    return typeof request === "function" ? (request as GwRequest) : undefined;
  }

  async function call<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeout = 20000,
  ): Promise<T> {
    const request = rpc();
    if (typeof request !== "function") {
      throw new Error("还没连上碧琪，请稍等几秒再试。");
    }
    return request<T>(method, params, timeout);
  }

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    parent: Node | null,
    text?: unknown,
  ): HTMLElementTagNameMap[K] {
    const node = doc!.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = String(text);
    }
    if (parent) {
      parent.appendChild(node);
    }
    return node;
  }

  function btn(
    label: string,
    className: string,
    parent: Node | null,
    onClick: () => void,
  ): HTMLButtonElement {
    const node = el("button", className, parent, label);
    node.type = "button";
    node.addEventListener("click", () => {
      onClick();
    });
    return node;
  }

  function dispatchModelsChanged(): void {
    root.dispatchEvent?.(new CustomEvent("pinkie:models-changed"));
  }

  function setStatus(text: string, tone = ""): void {
    if (!state.status) {
      return;
    }
    state.status.textContent = text || "";
    state.status.dataset.tone = tone;
    state.status.hidden = !text;
  }

  function capSwitch(
    label: string,
    checked: boolean,
    onChange: (next: boolean, node: HTMLButtonElement) => void,
  ): HTMLButtonElement {
    const node = el("button", "pinkie-user-settings__switch", null);
    node.type = "button";
    node.setAttribute("role", "switch");
    node.setAttribute("aria-label", label);
    node.setAttribute("aria-checked", String(Boolean(checked)));
    el("span", "pinkie-user-settings__switch-knob", node);
    node.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const next = node.getAttribute("aria-checked") !== "true";
      onChange(next, node);
    });
    return node;
  }

  async function saveCapability(
    providerRow: ModelSetupProviderRow,
    model: ModelSetupModelRow,
    patch: CapabilityPatch,
    { busyText, doneText, disableNode }: SaveOptions = {},
  ): Promise<void> {
    if (disableNode) {
      disableNode.disabled = true;
    }
    setStatus(busyText || "正在保存模型参数…");
    try {
      state.data = (await call("pinkie.modelSetup.setCapability", {
        providerId: providerRow.id,
        modelId: model.id,
        ...patch,
      })) as ModelSetupListPayload | null;
      if (disposed) {
        return;
      }
      renderList();
      setStatus(
        typeof doneText === "function" ? doneText(state.data) : doneText || "已保存。",
        "success",
      );
      dispatchModelsChanged();
    } catch (error) {
      if (disableNode) {
        disableNode.disabled = false;
      }
      setStatus(plainError(error), "error");
    }
  }

  function toggleCapability(
    cap: "vision" | "reasoning",
    providerRow: ModelSetupProviderRow,
    model: ModelSetupModelRow,
    next: boolean,
    buttonNode: HTMLButtonElement,
  ): Promise<void> {
    return saveCapability(
      providerRow,
      model,
      { [cap]: next },
      {
        busyText: capabilityBusyText(cap),
        doneText: capabilityText(cap, next, model),
        disableNode: buttonNode,
      },
    );
  }

  function renderModelParams(
    row: ModelSetupProviderRow,
    model: ModelSetupModelRow,
    capRow: HTMLElement,
  ): void {
    const more = el("div", "pinkie-model-setup__cap-more", capRow);
    const reasonRow = el("div", "pinkie-model-setup__cap-more-row", more);
    const reasonCopy = el("div", "pinkie-model-setup__cap-more-copy", reasonRow);
    el("span", "pinkie-model-setup__cap-more-title", reasonCopy, "支持思考");
    el("span", "pinkie-model-setup__cap-more-hint", reasonCopy, "模型本身带思考/推理过程时打开。");
    reasonRow.appendChild(
      capSwitch(`${row.label} ${model.id} 支持思考`, Boolean(model.reasoning), (next, node) => {
        void toggleCapability("reasoning", row, model, next, node);
      }),
    );

    const fields = el("div", "pinkie-model-setup__cap-fields", more);
    const ctxField = el("label", "pinkie-model-setup__field", fields);
    el("span", "", ctxField, "上下文长度上限（token）");
    const ctxInput = el("input", "pinkie-model-setup__input", ctxField);
    ctxInput.type = "number";
    ctxInput.min = "1024";
    ctxInput.max = "10000000";
    ctxInput.step = "1000";
    ctxInput.placeholder = "例如 128000";
    ctxInput.value = model.contextWindow ? String(model.contextWindow) : "";

    const maxField = el("label", "pinkie-model-setup__field", fields);
    el("span", "", maxField, "最大回复长度（token，留空用默认）");
    const maxInput = el("input", "pinkie-model-setup__input", maxField);
    maxInput.type = "number";
    maxInput.min = "0";
    maxInput.max = "2000000";
    maxInput.step = "1024";
    maxInput.placeholder = "默认不限";
    maxInput.value = model.maxTokens ? String(model.maxTokens) : "";

    const footer = el("div", "pinkie-model-setup__cap-more-actions", more);
    const presets = el("div", "pinkie-model-setup__cap-presets", footer);
    for (const [label, val] of CONTEXT_PRESETS) {
      btn(label, "pinkie-model-setup__chip", presets, () => {
        ctxInput.value = String(val);
      });
    }
    let saveBtn: HTMLButtonElement | null = null;
    const saveLimits = (): void => {
      const patch: CapabilityPatch = {};
      const rawCtx = ctxInput.value.trim();
      const rawMax = maxInput.value.trim();
      if (rawCtx) {
        patch.contextWindow = Number(rawCtx);
      }
      if (rawMax) {
        patch.maxTokens = Number(rawMax);
      } else if (model.maxTokens) {
        patch.maxTokens = 0;
      }
      if (!Object.keys(patch).length) {
        setStatus("先填上下文长度或最大回复长度再保存。", "error");
        return;
      }
      const display = modelDisplay(model);
      void saveCapability(row, model, patch, {
        busyText: "正在保存模型上限…",
        doneText: () => {
          const parts: string[] = [];
          if (patch.contextWindow !== undefined) {
            parts.push(`上下文 ${formatTokens(patch.contextWindow)}`);
          }
          if (patch.maxTokens === 0) {
            parts.push("最大回复已恢复默认");
          } else if (patch.maxTokens !== undefined) {
            parts.push(`最大回复 ${formatTokens(patch.maxTokens)}`);
          }
          return `已保存「${display}」的上限：${parts.join("，")}。`;
        },
        disableNode: saveBtn,
      });
    };
    saveBtn = btn("保存上限", `${B} ${B}--small ${B}--primary`, footer, saveLimits);
    const onEnter = (event: KeyboardEvent): void => {
      if (event.key === "Enter") {
        event.preventDefault();
        saveLimits();
      }
    };
    ctxInput.addEventListener("keydown", onEnter);
    maxInput.addEventListener("keydown", onEnter);
  }

  function renderCapabilities(
    row: ModelSetupProviderRow,
    models: ModelSetupModelRow[],
    item: HTMLElement,
    defaultModel: string,
  ): void {
    const details = el("details", "pinkie-model-setup__caps", item);
    details.open = state.openCaps.has(row.id);
    details.addEventListener("toggle", () => {
      if (details.open) {
        state.openCaps.add(row.id);
      } else {
        state.openCaps.delete(row.id);
      }
    });
    const visionCount = models.filter((m) => Boolean(m.vision)).length;
    el(
      "summary",
      "pinkie-model-setup__caps-summary",
      details,
      `模型能力（${visionCount}/${models.length} 个能看图片）`,
    );
    const capsBody = el("div", "pinkie-model-setup__caps-body", details);
    const capRows: Array<{ node: HTMLElement; text: string }> = [];
    let filterInput: HTMLInputElement | null = null;
    if (models.length > 8) {
      filterInput = el("input", "pinkie-model-setup__input pinkie-model-setup__filter", capsBody);
      filterInput.type = "search";
      filterInput.placeholder = `搜索 ${models.length} 个模型…`;
      filterInput.value = state.capFilters.get(row.id) || "";
    }
    const listBox = el("div", "pinkie-model-setup__caps-list", capsBody);
    listBox.addEventListener("scroll", () => {
      state.capScrolls.set(row.id, listBox.scrollTop || 0);
    });
    for (const model of models) {
      const modelKey = `${row.id}/${model.id}`;
      const capRow = el("div", "pinkie-model-setup__cap-row", listBox);
      const capMain = el("div", "pinkie-model-setup__cap-main", capRow);
      const capCopy = el("div", "pinkie-model-setup__cap-name", capMain);
      const displayName =
        model.name && model.name !== model.id ? `${model.name}（${model.id}）` : model.id;
      el("span", "", capCopy, displayName);
      if (modelKey === defaultModel) {
        el("span", "pinkie-model-setup__badge pinkie-model-setup__badge--default", capCopy, "默认");
      }
      const metaBits = [
        model.contextWindow ? `上下文 ${formatTokens(model.contextWindow)}` : "",
        model.maxTokens ? `回复 ${formatTokens(model.maxTokens)}` : "",
        model.reasoning ? "思考" : "",
      ].filter(Boolean);
      if (metaBits.length) {
        el("span", "pinkie-model-setup__cap-meta", capCopy, metaBits.join(" · "));
      }
      const capCtrl = el("div", "pinkie-model-setup__cap-control", capMain);
      el("span", "pinkie-model-setup__cap-label", capCtrl, "能看图片");
      capCtrl.appendChild(
        capSwitch(`${row.label} ${model.id} 能看图片`, Boolean(model.vision), (next, node) => {
          void toggleCapability("vision", row, model, next, node);
        }),
      );
      const expanded = state.openModelParams.has(modelKey);
      const moreBtn = btn(
        expanded ? "收起" : "参数",
        "pinkie-model-setup__more-btn",
        capCtrl,
        () => {
          if (state.openModelParams.has(modelKey)) {
            state.openModelParams.delete(modelKey);
          } else {
            state.openModelParams.add(modelKey);
          }
          renderList();
        },
      );
      moreBtn.setAttribute("aria-expanded", String(expanded));
      moreBtn.setAttribute("aria-label", `${row.label} ${model.id} 更多参数`);
      if (expanded) {
        renderModelParams(row, model, capRow);
      }
      capRows.push({ node: capRow, text: `${model.id} ${model.name || ""}`.toLowerCase() });
    }
    if (state.capScrolls.has(row.id)) {
      listBox.scrollTop = state.capScrolls.get(row.id) ?? 0;
    }
    if (filterInput) {
      const input = filterInput;
      const applyFilter = (): void => {
        const q = input.value.trim().toLowerCase();
        state.capFilters.set(row.id, input.value);
        for (const entry of capRows) {
          entry.node.hidden = Boolean(q && !entry.text.includes(q));
        }
      };
      input.addEventListener("input", applyFilter);
      applyFilter();
    }
  }

  function renderList(): void {
    const host = state.list;
    if (!host) {
      return;
    }
    host.replaceChildren();
    const rows = providerRows(state.data);
    if (!rows.length) {
      el(
        "p",
        "pinkie-model-setup__empty",
        host,
        "还没有接上任何服务商。点「添加服务商」，选一家、粘贴密钥就行。",
      );
      return;
    }
    const defaultModel = state.data?.defaultModel || "";
    for (const row of rows) {
      const item = el("div", "pinkie-model-setup__provider", host);
      item.dataset.enabled = String(row.enabled);
      const head = el("div", "pinkie-model-setup__provider-head", item);
      const copy = el("div", "pinkie-model-setup__provider-copy", head);
      const title = el("div", "pinkie-model-setup__provider-title", copy, row.label);
      if (row.isDefault) {
        el("span", "pinkie-model-setup__badge pinkie-model-setup__badge--default", title, "默认");
      }
      if (!row.enabled) {
        el("span", "pinkie-model-setup__badge", title, "已停用");
      }
      if (!row.managed) {
        el("span", "pinkie-model-setup__badge", title, "本机已有");
      }
      el("div", "pinkie-model-setup__provider-meta", copy, providerMeta(row));
      if (row.managed) {
        const actions = el("div", "pinkie-model-setup__provider-actions", head);
        if (row.enabled) {
          btn("编辑", `${B} ${B}--small`, actions, () => {
            openWizard(row);
          });
        }
        btn(row.enabled ? "停用" : "启用", `${B} ${B}--small`, actions, () => {
          void act(row.enabled ? "disable" : "enable", row);
        });
        btn("删除", `${B} ${B}--small pinkie-model-setup__danger`, actions, () => {
          const confirmFn = root.confirm;
          if (confirmFn?.(`删除「${row.label}」？它的密钥也会从这台电脑上删掉。`)) {
            void act("remove", row);
          }
        });
      }
      const models = Array.isArray(row.models) ? row.models : [];
      if (!row.enabled || !models.length) {
        continue;
      }
      renderCapabilities(row, models, item, defaultModel);
    }
  }

  async function act(
    method: "disable" | "enable" | "remove",
    row: ModelSetupProviderRow,
  ): Promise<void> {
    setStatus("正在处理…");
    try {
      state.data = (await call(`pinkie.modelSetup.${method}`, {
        providerId: row.id,
      })) as ModelSetupListPayload | null;
      if (disposed) {
        return;
      }
      renderList();
      setStatus(
        { disable: "已停用。", enable: "已重新启用。", remove: "已删除。" }[method],
        "success",
      );
    } catch (error) {
      setStatus(plainError(error), "error");
    }
  }

  async function refresh(): Promise<void> {
    try {
      const [presets, data] = await Promise.all([
        state.presets.length
          ? Promise.resolve({ presets: state.presets })
          : call("pinkie.modelSetup.presets"),
        call("pinkie.modelSetup.list"),
      ]);
      if (disposed) {
        return;
      }
      state.presets = (presets as { presets?: ModelSetupPreset[] } | null)?.presets || [];
      state.data = data as ModelSetupListPayload | null;
      renderList();
      if (state.data?.needsSetup && !state.wizard?.isConnected) {
        openWizard();
      }
    } catch (error) {
      setStatus(`暂时读不到模型服务：${plainError(error)}`, "error");
    }
  }

  function closeWizard(): void {
    state.wizard?.remove();
    state.wizard = null;
  }

  function openWizard(row?: ModelSetupProviderRow): void {
    const listHost = state.list;
    const win = listHost?.ownerDocument.defaultView;
    if (disposed || !listHost || !win) {
      return;
    }
    closeWizard();
    state.wizard = openModelSetupWizard(
      {
        doc: listHost.ownerDocument,
        win,
        listHost,
        presets: state.presets,
        call,
        getData: () => state.data,
        onSaved: (data) => {
          state.data = data;
          renderList();
          if (!data.needsSetup) {
            hideGuide();
          }
        },
        onClose: closeWizard,
      },
      row,
    );
  }

  // Settings card (mounted by the user-settings page).
  function mount(parent: HTMLElement, before: Node | null = null): HTMLElement {
    const card = el("section", "pinkie-user-settings__card pinkie-model-setup", null);
    card.id = "pinkie-model-setup";
    parent.insertBefore(card, before || null);
    const header = el("header", "pinkie-user-settings__card-header", card);
    putPageIcon(el("span", "pinkie-user-settings__icon", header), "key");
    el("h3", "pinkie-user-settings__card-title", header, "模型服务");
    el(
      "p",
      "pinkie-user-settings__card-hint",
      card,
      "用你自己的服务商和密钥。密钥只存在这台电脑上，界面只显示末四位，碧琪在聊天里也改不了。",
    );
    state.card = card;
    state.list = el("div", "pinkie-model-setup__list", card);
    const actions = el("div", "pinkie-user-settings__actions", card);
    btn("＋ 添加服务商", `${B} ${B}--primary`, actions, () => {
      openWizard();
    });
    state.status = el("p", "pinkie-user-settings__status pinkie-model-setup__status", card);
    state.status.hidden = true;
    const start = (): boolean => {
      if (typeof rpc() === "function") {
        void refresh();
        return true;
      }
      return false;
    };
    if (!start()) {
      let tries = 0;
      every(() => {
        tries += 1;
        return start() || tries > 60;
      }, 500);
    }
    try {
      if (root.sessionStorage?.getItem(FOCUS_FLAG)) {
        root.sessionStorage.removeItem(FOCUS_FLAG);
        later(() => {
          (doc!.getElementById("pinkie-official-service") ?? card).scrollIntoView({
            block: "start",
            behavior: "smooth",
          });
        }, 300);
      }
    } catch {
      // sessionStorage can be unavailable (privacy mode); focusing is optional.
    }
    return card;
  }

  // Main-screen guide: when no model is usable, ask the user to set one up
  // instead of waiting for the first message to fail.
  function hideGuide(): void {
    guide?.remove();
    guide = null;
  }

  function openSettings(): void {
    try {
      root.sessionStorage?.setItem(FOCUS_FLAG, "1");
    } catch {
      // Optional focus hint only.
    }
    hideGuide();
    const link = doc!.querySelector<HTMLAnchorElement>(
      'a[href="/settings/general"], a[href$="/settings/general"]',
    );
    if (link) {
      link.click();
    } else if (root.location) {
      root.location.assign(`/settings/general${root.location.hash}`);
    }
    later(() => {
      (
        doc!.getElementById("pinkie-official-service") ?? doc!.getElementById("pinkie-model-setup")
      )?.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 600);
  }

  function showGuide(): void {
    if (guide || disposed || String(root.location?.pathname ?? "").startsWith("/settings")) {
      return;
    }
    try {
      if (root.sessionStorage?.getItem(DISMISS_FLAG)) {
        return;
      }
    } catch {
      // Treat unreadable storage as "not dismissed".
    }
    if (!doc!.body) {
      return;
    }
    const node = el("div", "pinkie-model-guide", doc!.body);
    guide = node;
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "先配一个模型");
    el("strong", "pinkie-model-guide__title", node, "先给碧琪接上一个模型");
    el(
      "p",
      "pinkie-model-guide__text",
      node,
      "现在还没有能用的模型。登录官方服务，或者接上自己的服务商，就能开始聊天。",
    );
    const row = el("div", "pinkie-model-guide__actions", node);
    btn("去配置", "pinkie-model-guide__primary", row, openSettings);
    btn("稍后", "pinkie-model-guide__later", row, () => {
      try {
        root.sessionStorage?.setItem(DISMISS_FLAG, "1");
      } catch {
        // Dismissal just won't persist across reloads.
      }
      hideGuide();
    });
  }

  async function checkGuide(attempt = 0): Promise<void> {
    if (disposed || !guideLifecycle?.canRead()) {
      return;
    }
    if (typeof rpc() !== "function") {
      if (attempt < 120) {
        later(() => {
          void checkGuide(attempt + 1);
        }, 1000);
      }
      return;
    }
    try {
      const data = (await call(
        "pinkie.modelSetup.list",
        {},
        10000,
      )) as ModelSetupListPayload | null;
      if (disposed || !guideLifecycle?.active()) {
        return;
      }
      if (data?.needsSetup) {
        showGuide();
      } else {
        hideGuide();
      }
    } catch (error) {
      if (
        attempt < 5 &&
        guideLifecycle?.active() &&
        !isUnsupportedBackgroundRead(error, "pinkie.modelSetup.list")
      ) {
        later(() => {
          void checkGuide(attempt + 1);
        }, 3000);
      }
    }
  }

  function activate(): PinkieModelSetupApi | null {
    // Stay completely inert when the legacy injection (or anyone else) already owns it.
    if (disposed || root[SETUP_KEY] !== undefined) {
      return null;
    }
    guideLifecycle = bindDocumentReadLifecycle(doc!.defaultView, doc!, {
      resume: () => void checkGuide(),
    });
    api = Object.freeze({ mount, refresh, openSettings, checkGuide });
    root[SETUP_KEY] = api;
    void checkGuide();
    return api;
  }

  const onReady = (): void => {
    activate();
  };
  let waitingForReady = false;
  if (doc.readyState === "loading") {
    waitingForReady = true;
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  } else {
    activate();
  }

  return {
    get api() {
      return api;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      guideLifecycle?.dispose();
      if (waitingForReady) {
        doc.removeEventListener("DOMContentLoaded", onReady);
      }
      const stopTimeout = root.clearTimeout ?? globalThis.clearTimeout;
      const stopInterval = root.clearInterval ?? globalThis.clearInterval;
      for (const id of timeouts) {
        stopTimeout(id);
      }
      timeouts.clear();
      for (const id of intervals) {
        stopInterval(id);
      }
      intervals.clear();
      closeWizard();
      hideGuide();
      if (api && root[SETUP_KEY] === api) {
        delete root[SETUP_KEY];
      }
      api = null;
    },
  };
}
