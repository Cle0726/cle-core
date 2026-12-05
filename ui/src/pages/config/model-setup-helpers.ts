// Pure helpers migrated from super-pinkie's ui/injections/laolao-model-setup.js
// (K6-18 settings family). No DOM, no window globals, no timers.
// Secrets stay in the caller's input field; nothing here stores or logs them.

/** Strip the JS `Error:` prefix only when the message is already Chinese;
 *  otherwise use a generic wording so raw backend errors cannot leak. */
export function plainError(error: unknown): string {
  const text = String((error as { message?: unknown })?.message ?? error ?? "");
  return /[㐀-鿿]/.test(text) ? text.replace(/^Error:\s*/, "") : "操作没有完成，请稍后重试。";
}

/** Compact context-window display: exact M/K multiples when possible. */
export function formatTokens(value: unknown): string {
  const num = Number(value) || 0;
  if (!num) {
    return "";
  }
  if (num >= 1_000_000 && num % 1_000_000 === 0) {
    return `${num / 1_000_000}M`;
  }
  if (num >= 1000 && num % 1000 === 0) {
    return `${num / 1000}K`;
  }
  return num.toLocaleString("en-US");
}

export type ProviderRow = {
  modelCount?: number;
  keyTail?: string;
  hasKey?: boolean;
};

/** The small meta line under a provider title. */
export function providerMeta(row: ProviderRow): string {
  return [
    row.modelCount ? `${row.modelCount} 个模型` : "",
    row.keyTail ? `密钥 ${row.keyTail}` : row.hasKey ? "" : "没有密钥",
  ]
    .filter(Boolean)
    .join(" · ");
}

export type Preset = { id: string; label: string; region?: string };

export function presetRegionLabel(region: string | null | undefined): string {
  return region === "cn" ? "国内" : region === "intl" ? "国外 · 可能要代理" : "自己填地址";
}

export type WizardFields = {
  presetId: string;
  providerId?: string;
  apiKey: string;
  baseUrl?: string;
};

/** Parameters for `pinkie.modelSetup.test`. `baseUrl` is omitted when blank. */
export function testParams(fields: WizardFields): Record<string, unknown> {
  return {
    preset: fields.presetId,
    providerId: fields.providerId,
    apiKey: fields.apiKey,
    ...(fields.baseUrl ? { baseUrl: fields.baseUrl } : {}),
  };
}

export type ModelChoice = { id?: string; name?: string };

export function modelDisplay(model: ModelChoice): string {
  return model.name && model.name !== model.id ? model.name : String(model.id ?? "");
}

export function capabilityText(
  cap: "vision" | "reasoning",
  on: boolean,
  model: ModelChoice,
): string {
  const display = modelDisplay(model);
  if (cap === "vision") {
    return on
      ? `已打开「${display}」的能看图片；如果上游其实不支持，发图时会报错，可以再关掉。`
      : `已关闭「${display}」的能看图片。`;
  }
  return on ? `已打开「${display}」的思考支持。` : `已关闭「${display}」的思考支持。`;
}

export function capabilityBusyText(cap: "vision" | "reasoning"): string {
  return cap === "vision" ? "正在保存看图设置…" : "正在保存思考设置…";
}

/** Guard used before calling test: a new provider needs a pasted key; editing
 *  may keep the stored one by leaving the field blank. */
export function needsKey(fields: WizardFields, editing: boolean): boolean {
  return !fields.apiKey.trim() && !editing;
}
