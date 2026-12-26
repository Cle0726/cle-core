// Product's common-settings cards. The generic dashboard and Advanced form remain owned by Core;
// host-specific controls delegate to the existing bridges rather than inventing capabilities.
import { joinVersionDigits, modelBrand } from "../chat/model-display.ts";
import type { ModelLike } from "../chat/model-family-folding.ts";
import { saveSettingsPatch } from "./permission-preset-save.ts";
import type { QuickSettingsProps } from "./quick.ts";
import type { SettingsRequest } from "./settings-user-cards.ts";
import {
  configFromSnapshot,
  isObject,
  thinkingChanges,
  thinkingValue,
  fastModeValue,
  fastModeChanges,
  matchingPreset,
  presetChanges,
  PRESET_CARDS,
  type ConfigChange,
} from "./user-settings-rules.ts";

type Kit = {
  root: HTMLElement;
  active: () => boolean;
  signal: AbortSignal;
  request: SettingsRequest;
  card: (icon: string, title: string, hint: string) => HTMLElement;
  row: (
    el: HTMLElement,
    label: string,
    hint?: string,
  ) => { item: HTMLElement; control: HTMLElement };
  make: <T extends keyof HTMLElementTagNameMap>(
    tag: T,
    kind: string,
    parent: HTMLElement,
    text?: string,
  ) => HTMLElementTagNameMap[T];
  button: (el: HTMLElement, title: string, click: () => void, kind?: string) => HTMLButtonElement;
  pressed: (el: HTMLElement, value: boolean) => void;
  status: (el: HTMLElement) => HTMLElement;
  settings: () => QuickSettingsProps | undefined;
  onConfig?: (config: Record<string, unknown>) => void;
};

type CatalogModel = ModelLike & {
  sources?: readonly string[];
  default?: boolean;
  isDefault?: boolean;
  primary?: boolean;
};

type SettingsHost = Window & {
  __pinkieNativeBridge?: { savePrefs(patch: Record<string, unknown>): Promise<unknown> };
  __pinkieMotion?: { readonly reduce: boolean; set(value: boolean): void };
  __pinkieGameFx?: {
    buildSettings(
      host: HTMLElement,
      tools: { row: Kit["row"]; setPressed: Kit["pressed"] },
    ): unknown;
  };
  __laolaoModelPickerCatalog?: {
    load(agent: string): Promise<ModelLike[]>;
    present: (models: ModelLike[], value: string) => CatalogModel[];
    group: (model: ModelLike) => string;
    brand?: (provider: string, id: string) => string;
  };
};

// Preserve the legacy diagnostic categories without sending a potentially sensitive
// RPC message, error object, or arbitrary server-supplied text to the console or UI.
export function friendlyError(error: unknown): string {
  const original =
    typeof error === "string"
      ? error
      : isObject(error) && typeof error.message === "string"
        ? error.message
        : "";
  const categories = [
    [/(?:hash|version|conflict)/i, "conflict", "设置刚刚有变化，请重新打开后再试。"],
    [
      /(?:schema|invalid|required|validation|parse)/i,
      "validation",
      "这项设置不符合当前要求，请检查高级设置。",
    ],
    [
      /(?:unauthori[sz]ed|forbidden|permission|authentication|token)/i,
      "permission",
      "当前连接没有修改权限。",
    ],
    [
      /(?:timeout|timed out|disconnect|connection|network|closed)/i,
      "connection",
      "连接暂时中断，请恢复连接后重试。",
    ],
  ] as const;
  const matched = categories.find(([pattern]) => pattern.test(original));
  console.warn("[pinkie] 设置操作没完成", matched?.[1] ?? "unknown");
  return matched?.[2] ?? "操作没有完成，请到高级设置查看原因。";
}

export function productSettingsPanel({
  root,
  active,
  signal,
  request,
  card,
  row,
  make,
  button,
  pressed,
  status,
  settings,
  onConfig,
}: Kit) {
  const win = root.ownerDocument.defaultView as SettingsHost;
  const choices = (
    parent: HTMLElement,
    entries: ReadonlyArray<readonly [string, string]>,
    choose: (id: string) => void,
    attr?: string,
  ) => {
    const group = make("div", "segments", parent);
    const buttons = entries.map(([id, label]) => {
      const b = button(group, label, () => choose(id), "choice");
      if (attr) {
        b.dataset[attr] = id;
      }
      return [id, b] as const;
    });
    return {
      group,
      buttons,
      paint: (value: string) => buttons.forEach(([id, b]) => pressed(b, id === value)),
    };
  };
  const intro = make("div", "intro", root);
  make("h2", "title", intro, "碧琪的常用设置");
  make("p", "intro-copy", intro, "把常用的几件事调成顺手的样子。修改后会自动保存。");
  const mode = card("mode", "碧琪", "选择新建聊天时先进入的模式。");
  const modes = [
    ["chat", "唠嗑"],
    ["project", "项目"],
    ["thinking", "想法"],
    ["learning", "学习"],
    ["unrestricted", "无限制"],
    ["metre", "Metre"],
  ] as const;
  const modeChoice = choices(
    row(mode, "默认模式", "会影响之后新建的聊天。").control,
    modes,
    (id) => {
      try {
        win.localStorage.setItem("laolao:active-mode", id);
        modeChoice.paint(id);
        modeStatus.textContent = "已保存，之后新建的聊天会使用这个模式。";
        modeStatus.dataset.state = "success";
      } catch {
        modeStatus.textContent = "保存失败，请重试。";
        modeStatus.dataset.state = "error";
      }
    },
    "mode",
  );
  modeChoice.group.classList.add("pinkie-user-settings__segments--wrap");
  const modeStatus = status(mode);
  function syncMode() {
    try {
      const stored = win.localStorage.getItem("laolao:active-mode"),
        session = new URL(win.location.href).searchParams.get("session") ?? "";
      modeChoice.paint(
        modes.find(([m]) => m === stored)?.[0] ??
          modes.find(([m]) => session.startsWith("agent:" + m + ":"))?.[0] ??
          "chat",
      );
    } catch {
      modeChoice.paint("chat");
    }
  }
  const style = card(
    "style",
    "回答风格",
    "新会话默认用哪种写法。每个会话也可以在输入框下面单独改。",
  );
  const styles = choices(
    row(style, "默认风格", "只管写法，不会盖过安全和谨慎规则。").control,
    [
      ["default", "默认"],
      ["concise", "简洁"],
      ["detailed", "详细讲解"],
      ["casual", "口语聊天"],
      ["formal", "正式书面"],
      ["custom", "自定义"],
    ],
    (id) => void writeStyle({ defaultStyle: id }),
    "style",
  );
  styles.group.classList.add("pinkie-user-settings__segments--wrap");
  const custom = make("div", "custom-style", style),
    area = make("textarea", "textarea", custom);
  area.maxLength = 1000;
  area.rows = 4;
  area.placeholder = "例如：先给结论，再分点；每点不超过两句；不要用表情。";
  area.setAttribute("aria-label", "自定义回答风格");
  const counter = make("span", "hint", custom, "0 / 1000");
  counter.classList.add("pinkie-user-settings__counter");
  const styleStatus = status(style);
  let styleState: Record<string, unknown> = {},
    writing = Promise.resolve();
  function paintStyle(value: Record<string, unknown>) {
    if (!active()) {
      return;
    }
    styleState = { ...styleState, ...value };
    const selected =
      typeof styleState.defaultStyle === "string" ? styleState.defaultStyle : "default";
    styles.paint(selected);
    custom.hidden = selected !== "custom";
    if (root.ownerDocument.activeElement !== area) {
      area.value = typeof styleState.customStyle === "string" ? styleState.customStyle : "";
    }
    counter.textContent = [...area.value].length + " / 1000";
  }
  function writeStyle(patch: Record<string, unknown>) {
    writing = writing.then(async () => {
      if (!active()) {
        return;
      }
      try {
        const result = win["__pinkieNativeBridge"]?.savePrefs
          ? await win["__pinkieNativeBridge"].savePrefs(patch)
          : await request("pinkie.prefs.set", patch);
        if (!active()) {
          return;
        }
        if (
          !isObject(result) ||
          result.ok === false ||
          !Object.keys(patch).every((key) => result[key] === patch[key])
        ) {
          throw new Error();
        }
        paintStyle(result);
        styleStatus.textContent = "已保存";
        styleStatus.dataset.state = "success";
      } catch (error) {
        if (active()) {
          styleStatus.textContent = "没保存上：" + friendlyError(error);
          styleStatus.dataset.state = "error";
        }
      }
    });
  }
  paintStyle({});
  let debounce = 0;
  area.addEventListener(
    "input",
    () => {
      counter.textContent = [...area.value].length + " / 1000";
      win.clearTimeout(debounce);
      debounce = win.setTimeout(() => writeStyle({ customStyle: area.value }), 600);
    },
    { signal },
  );
  signal.addEventListener("abort", () => win.clearTimeout(debounce), { once: true });
  // These cards follow the Product-owned official-service/model-setup slots.
  function buildDetail() {
    const model = card("model", "模型与思考", "选择碧琪默认使用的模型和回答节奏。");
    const picker = button(
      row(model, "默认模型", "显示名称来自可用模型目录。").control,
      "正在读取…",
      () => openMenu(Boolean(menu.hidden)),
      "model-button",
    );
    picker.setAttribute("aria-haspopup", "listbox");
    const menu = make("div", "model-menu", model);
    const brands = make("div", "brand-row", menu),
      list = make("div", "model-list", menu);
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "选择默认模型");
    function openMenu(open: boolean) {
      menu.hidden = !open;
      picker.setAttribute("aria-expanded", String(open));
    }
    openMenu(false);
    model.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && !e.isComposing && !menu.hidden) {
          e.preventDefault();
          e.stopPropagation();
          openMenu(false);
          picker.focus({ preventScroll: true });
        }
      },
      { signal },
    );
    const think = choices(
      row(model, "思考深度").control,
      [
        ["off", "关闭"],
        ["low", "浅"],
        ["medium", "中"],
        ["high", "深"],
      ],
      (id) => save((c) => thinkingChanges(id, c), modelStatus),
    );
    const speed = choices(
      row(model, "回复速度").control,
      [
        ["auto", "自动"],
        ["true", "快速"],
        ["false", "标准"],
      ],
      (id) =>
        save(
          (c) =>
            fastModeChanges(id, c).map(([path, v]) => [
              path,
              v === id && id !== "auto" ? id === "true" : v,
            ]),
          modelStatus,
        ),
    );
    const modelStatus = status(model);
    const ability = card("shield", "碧琪能做什么", "选择碧琪可以使用的能力。");
    const grid = make("div", "preset-grid", ability);
    const presetButtons = PRESET_CARDS.map((p) => {
      const b = button(
        grid,
        "",
        () => save((c) => presetChanges(p.id, c), abilityStatus, p.id),
        "preset",
      );
      b.dataset.preset = p.id;
      make("span", "preset-title", b, p.title);
      make("span", "preset-detail", b, p.detail);
      return [p.id, b] as const;
    });
    const customPreset = make("p", "custom", ability, "当前配置：自定义（在高级设置中修改）");
    customPreset.hidden = true;
    make(
      "p",
      "soft-note",
      ability,
      "权限修改会按现有设置流程应用；如网关提示需要重启，重启后生效。",
    );
    const abilityStatus = status(ability);
    let current = "",
      lastConfig: Record<string, unknown> | undefined,
      configQueue = Promise.resolve(),
      models: CatalogModel[] = [];
    const modelChoices: Array<readonly [CatalogModel, HTMLButtonElement]> = [];
    function matchesCurrent(item: CatalogModel) {
      return (
        Boolean(current) &&
        (item.sources?.includes(current) ||
          item.provider + "/" + item.id === current ||
          item.id === current)
      );
    }
    function displayModelName(value: string) {
      const normalized = value.trim();
      if (!normalized || normalized.toLowerCase() === "default") {
        const preferred = models.find((item) => item.default || item.isDefault || item.primary);
        return preferred?.name || "由碧琪自动选择";
      }
      const id = normalized.split("/").at(-1) ?? "";
      const item = models.find(
        (entry) =>
          entry.sources?.includes(normalized) ||
          entry.provider + "/" + entry.id === normalized ||
          entry.id === normalized ||
          entry.id === id,
      );
      return (
        item?.name ||
        joinVersionDigits(id.split(/[-_.]+/).filter(Boolean))
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
          .join(" ") ||
        "由碧琪自动选择"
      );
    }
    function paintModelSelection() {
      const selected = models.find(matchesCurrent);
      picker.textContent = displayModelName(current);
      for (const [item, b] of modelChoices) {
        const on = matchesCurrent(item);
        b.classList.toggle("is-selected", on);
        b.setAttribute("aria-selected", String(on));
      }
      return selected;
    }
    function paintConfig(config: Record<string, unknown>) {
      const agents = isObject(config.agents) ? config.agents : {},
        defaults = isObject(agents.defaults) ? agents.defaults : {};
      lastConfig = config;
      current =
        typeof defaults.model === "string"
          ? defaults.model
          : isObject(defaults.model)
            ? ([defaults.model.primary, defaults.model.model, defaults.model.id].find(
                (value): value is string => typeof value === "string" && Boolean(value),
              ) ?? "")
            : "";
      paintModelSelection();
      think.paint(thinkingValue(config));
      speed.paint(fastModeValue(config));
      const id = matchingPreset(config);
      for (const [key, b] of presetButtons) {
        pressed(b, key === id);
      }
      customPreset.hidden = Boolean(id);
      onConfig?.(config);
    }
    async function refreshConfig() {
      const snapshot = await request("config.get", {});
      const cfg = configFromSnapshot(snapshot);
      if (
        active() &&
        cfg &&
        isObject(snapshot) &&
        typeof snapshot.hash === "string" &&
        snapshot.hash.trim()
      ) {
        syncMode();
        paintConfig(cfg);
      }
    }
    function configReceipt(el: HTMLElement, text: string, state: "busy" | "success" | "error") {
      el.textContent = text;
      el.dataset.state = state;
    }
    function save(
      changes: (config: Record<string, unknown>) => ConfigChange[],
      el: HTMLElement,
      presetId?: string,
    ) {
      configQueue = configQueue.then(async () => {
        if (!active()) {
          return;
        }
        configReceipt(el, "正在保存…", "busy");
        try {
          let applied: Record<string, unknown> | undefined;
          const { restartRequired } = await saveSettingsPatch(async (method, params) => {
            const result = await request(method, params);
            // The helper owns the versioned source merge and requires an explicit
            // success receipt. Keep that confirmed config if a restart interrupts
            // the subsequent read, instead of falsely reporting a failed save.
            if (
              method === "config.apply" &&
              isObject(result) &&
              result.ok === true &&
              typeof params.raw === "string"
            ) {
              applied = JSON.parse(params.raw) as Record<string, unknown>;
            }
            return result;
          }, changes);
          if (!active()) {
            return;
          }
          if (applied) {
            paintConfig(applied);
          }
          configReceipt(
            el,
            restartRequired ? "已保存；重启网关后生效。" : "已保存并应用。",
            "success",
          );
          try {
            await refreshConfig();
          } catch {
            // A successfully applied setting remains confirmed during reconnect.
          }
          if (active() && presetId && lastConfig && matchingPreset(lastConfig) !== presetId) {
            configReceipt(
              el,
              "预设已保存；高级设置里的单独权限规则仍保留，所以当前仍显示为自定义。",
              "success",
            );
          }
        } catch (error) {
          if (active()) {
            configReceipt(el, "保存失败：" + friendlyError(error), "error");
          }
        }
      });
    }
    picker.disabled = true;
    void (async () => {
      try {
        await refreshConfig();
      } catch {
        if (active()) {
          configReceipt(modelStatus, "暂时无法读取模型设置。", "error");
        }
      }
      const catalog = win["__laolaoModelPickerCatalog"];
      if (!catalog || !active()) {
        return;
      }
      try {
        const data = await catalog.load("main");
        if (!active()) {
          return;
        }
        models = catalog.present(data, current);
        const groups = new Set(models.map((m) => catalog.group(m)));
        const show = (group: string) => {
          for (const b of brands.querySelectorAll("button")) {
            pressed(b, b.textContent === group);
          }
          for (const b of list.querySelectorAll("button")) {
            b.hidden = b.dataset.group !== group;
          }
        };
        for (const group of groups) {
          const sample = models.find((entry) => catalog.group(entry) === group);
          const brand = sample
            ? catalog.brand?.(sample.provider, sample.id) || modelBrand(sample.provider, sample.id)
            : "crossmodel";
          const tab = button(brands, group, () => show(group), "brand");
          tab.dataset.brand = brand;
        }
        for (const m of models) {
          const ref = m.provider + "/" + m.id;
          const b = button(
            list,
            m.name || displayModelName(m.id),
            () => {
              openMenu(false);
              save((c) => {
                const defs =
                  isObject(c.agents) && isObject(c.agents.defaults) ? c.agents.defaults : {};
                return [
                  [
                    isObject(defs.model)
                      ? ["agents", "defaults", "model", "primary"]
                      : ["agents", "defaults", "model"],
                    ref,
                  ],
                ];
              }, modelStatus);
            },
            "model-choice",
          );
          Object.assign(b.dataset, {
            group: catalog.group(m),
            modelGroup: catalog.group(m),
            id: m.id,
            ref,
          });
          b.setAttribute("role", "option");
          modelChoices.push([m, b]);
        }
        const selected = paintModelSelection();
        if (groups.size) {
          show(selected ? catalog.group(selected) : [...groups][0]);
          picker.disabled = false;
        }
      } catch (error) {
        if (active()) {
          picker.textContent = "暂时无法读取模型";
          configReceipt(modelStatus, "模型目录读取失败：" + friendlyError(error), "error");
        }
      }
    })();
    const appearance = card("tone", "外观与声音", "只显示当前已有的外观设置。");
    const themes = choices(
      row(appearance, "主题").control,
      [
        ["claw", "碧琪经典"],
        ["knot", "丝带柔粉"],
        ["dash", "彩虹点点"],
        ["custom", "自定义主题"],
      ],
      (id) => {
        const p = settings();
        if (!p) {
          return;
        }
        if (id === "custom" && !p.hasCustomTheme) {
          p.onOpenCustomThemeImport?.();
        } else if (id === "claw" || id === "knot" || id === "dash" || id === "custom") {
          if (id !== p.theme) {
            p.setTheme(id);
          }
          themes.paint(id);
        }
        // Opening or selecting an imported theme does not save a new theme.
        appearanceStatus.textContent = id === "custom" ? "" : "主题已保存到这台设备。";
        appearanceStatus.dataset.state = id === "custom" ? "" : "success";
      },
    );
    themes.group.classList.add("pinkie-user-settings__segments--wrap");
    const shades = choices(
      row(appearance, "明暗模式").control,
      [
        ["light", "浅色"],
        ["dark", "深色"],
        ["system", "跟随系统"],
      ],
      (id) => {
        if (id === "light" || id === "dark" || id === "system") {
          const p = settings();
          if (!p) {
            return;
          }
          p.setThemeMode(id);
          shades.paint(id);
          receipt("明暗模式已保存到这台设备。");
        }
      },
    );
    const refreshTheme = () => {
      themes.paint(settings()?.theme ?? "");
      shades.paint(settings()?.themeMode ?? "");
    };
    refreshTheme();
    const motion = choices(
      row(
        appearance,
        "减少动效",
        "默认开启完整特效。容易晕动或想更安静时再打开。更多特效和性能选项在右侧栏的「进阶调节」。",
      ).control,
      [
        ["full", "完整特效"],
        ["reduce", "减少动效"],
      ],
      (id) => {
        const api = win["__pinkieMotion"];
        if (!api) {
          return;
        }
        api.set(id === "reduce");
        paintMotion();
        receipt(id === "reduce" ? "已减少动效" : "已恢复完整特效");
      },
    );
    function paintMotion() {
      motion.paint(win["__pinkieMotion"]?.reduce ? "reduce" : "full");
    }
    paintMotion();
    win.addEventListener("pinkie:motion-change", paintMotion, { signal });
    const marks = row(
      appearance,
      "碧琪做完时提醒我",
      "切到别的窗口时，做完、出错或等你确认，碧琪会在界面上标出来。点亮的是开着的。系统通知在「通知与快捷」里开关。",
    ).control;
    const soundKey = "pinkie.study.sound.v1";
    let on = true,
      volume = "low";
    try {
      const s = JSON.parse(win.localStorage.getItem(soundKey) ?? "null");
      if (isObject(s)) {
        on = s.on !== false;
        volume = s.volume === "mid" ? "mid" : "low";
      }
    } catch {
      /* Use the quiet default on malformed storage. */
    }
    const sound = choices(
      row(appearance, "学习音效", "背一背和刷题时的提示音。").control,
      [
        ["on", "开"],
        ["off", "关"],
      ],
      (id) => setSound(id === "on", volume),
    );
    const volumes = choices(
      row(appearance, "音量").control,
      [
        ["low", "小"],
        ["mid", "中"],
      ],
      (id) => setSound(on, id),
    );
    sound.buttons.forEach(([id, b]) =>
      b.setAttribute("aria-label", id === "on" ? "打开学习音效" : "关闭学习音效"),
    );
    volumes.buttons.forEach(([id, b]) =>
      b.setAttribute("aria-label", id === "low" ? "学习音效音量小" : "学习音效音量中"),
    );
    function setSound(next: boolean, level: string) {
      try {
        win.localStorage.setItem(soundKey, JSON.stringify({ on: next, volume: level }));
        on = next;
        volume = level;
        syncSound();
        win.dispatchEvent(new CustomEvent("pinkie:study-sound"));
        receipt(
          on
            ? volume === "mid"
              ? "学习音效已开，音量中。"
              : "学习音效已开，音量小。"
            : "学习音效已关。",
        );
      } catch {
        appearanceStatus.textContent = "声音设置没有保存，请重试。";
        appearanceStatus.dataset.state = "error";
      }
    }
    function syncSound() {
      sound.paint(on ? "on" : "off");
      volumes.paint(volume);
    }
    syncSound();
    const fx = make("div", "gamefx", appearance);
    const mountFx = () => win["__pinkieGameFx"]?.buildSettings(fx, { row, setPressed: pressed });
    if (!mountFx()) {
      win.addEventListener("pinkie:gamefx-ready", mountFx, { signal, once: true });
    }
    make("p", "soft-note", appearance, "语音输入和朗读可在聊天输入区使用；目前没有单独的开关。");
    const appearanceStatus = status(appearance);
    function receipt(message: string) {
      appearanceStatus.textContent = message;
      appearanceStatus.dataset.state = "success";
    }
    return { marks, receipt };
  }
  return { buildDetail, paintStyle };
}
