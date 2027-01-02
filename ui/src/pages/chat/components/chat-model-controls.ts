// Chat-owned model, reasoning, and speed picker.
import { html, nothing } from "lit";
import { guard } from "lit/directives/guard.js";
import { keyed } from "lit/directives/keyed.js";
import { repeat } from "lit/directives/repeat.js";
import { styleMap } from "lit/directives/style-map.js";
import type {
  GatewaySessionRow,
  ModelCatalogEntry,
  SessionsListResult,
} from "../../../api/types.ts";
import { inferControlUiPublicAssetPath } from "../../../app/public-assets.ts";
import { icons } from "../../../components/icons.ts";
import "../../../components/tooltip.ts";
import { t } from "../../../i18n/index.ts";
import {
  normalizeChatModelProviderId,
  resolvePreferredServerChatModelValue,
} from "../../../lib/chat/model-ref.ts";
import {
  resolveChatFastModeSelectState,
  resolveChatModelSelectState,
  type ChatFastModeSelectState,
  type ChatFastModeSelectValue,
  type ChatModelSelectOption,
} from "../../../lib/chat/model-select-state.ts";
import {
  formatThinkingOverrideLabel,
  resolveChatThinkingSelectState,
} from "../../../lib/chat/thinking.ts";
import { tempoOf, tempoPeriod } from "../../../lib/metre-skin/metre-skin.ts";
import "./chat-model-controls-artwork.css";
import { groupedPresentationModels } from "../../../lib/model-picker/catalog-order.ts";
import { brandIconStyle, surfaceBrand } from "../../../lib/model-picker/catalog-surface.ts";
import { saveTierChoice, setEnhancement } from "../../../lib/model-picker/reasoning-tiers.ts";
import { getSafeLocalStorage } from "../../../local-storage.ts";
import { qualified, toModelLikes } from "../model-catalog-presentation.ts";
import { modelSelectionPatch } from "../model-family-folding.ts";
import {
  familyForModelRef,
  familySliderStops,
  familyTierFor,
  findFoldedOptionIndex,
  foldChatModelOptions,
  type FamilySliderStop,
  type FoldedModelOption,
} from "../model-picker-family.ts";
import { resolveNineTier, selectNineTier } from "../reasoning-tiers.ts";
import {
  nativePickerLayout,
  pinkieSurfaceActive,
  resetModelSurfaceSearch,
  resolveModelSurface,
  surfaceRowStyle,
} from "./chat-model-controls-surface.ts";

// Ported from the injection's model-option click handler (laolao-model-picker.js):
// selecting a model re-runs `modelSelectionPatch`. A plain model keeps the workbuddy
// streaming override (provider "mm", id starting with "workbuddy/", reasoning === true
// forces thinkingLevel "high"). A family choice (`family` set) also routes `value` to
// the endpoint that carries `thinkingValue` and returns the level that endpoint implies.
export function applyChatModelOptionSelection(params: {
  catalog: readonly ModelCatalogEntry[];
  thinkingValue: string;
  value: string;
  family?: string;
}): { model: string; thinkingValue: string } {
  const models = toModelLikes(params.catalog);
  const patch = modelSelectionPatch(
    params.value,
    params.family ?? "",
    models,
    params.thinkingValue,
  );
  return {
    model: patch.model ?? params.value,
    thinkingValue:
      params.family && patch.thinkingLevel === null
        ? ""
        : (patch.thinkingLevel ?? params.thinkingValue),
  };
}

export type ChatModelControlsProps = {
  activeRunId: string | null;
  agentDefaultModel?: string;
  connected: boolean;
  draftScope: object;
  gatewayAvailable: boolean;
  loading: boolean;
  modelCatalog: ModelCatalogEntry[];
  modelOverrides?: Readonly<Record<string, string | null | undefined>>;
  modelSwitching: boolean;
  modelsLoading?: boolean;
  sending: boolean;
  sessionKey: string;
  sessionsResult: SessionsListResult | null;
  stream: string | null;
  onFastModeSelect?: (value: ChatFastModeSelectValue, sessionKey: string) => unknown;
  onModelSelect?: (value: string, sessionKey: string) => unknown;
  onRequestUpdate?: () => void;
  onThinkingSelect?: (value: string, sessionKey: string) => unknown;
};

type ChatModelProviderOption = ChatModelSelectOption & {
  provider: string;
};

type ChatModelPickerDraft = {
  fastModeValue: ChatFastModeSelectValue;
  initialFastModeValue: ChatFastModeSelectValue;
  initialModelValue: string;
  initialThinkingValue: string;
  modelValue: string;
  saving: boolean;
  thinkingValue: string;
  /** Family slider stops captured when the user first moves the slider, so the
   *  ladder stays put while dragging routes the model between endpoints. */
  familyStops?: FamilySliderStop[];
  familyStopsKey?: string;
  /** Nine-tier slider: the tier picked in this draft ("" = back to default). */
  tier?: string;
  /** A model-option change clears the previous route's remembered enhancement. */
  resetTierChoice?: boolean;
  view?: "model" | "effort";
};

/** The nine-tier slider belongs to the Pinkie skin; plain C.le. keeps the native ladder. */
function pinkieTiersActive(): boolean {
  return (
    typeof document !== "undefined" && document.documentElement.hasAttribute("data-laolao-mode")
  );
}

type ChatModelPickerDraftStore = {
  delete: () => void;
  get: () => ChatModelPickerDraft | undefined;
  set: (draft: ChatModelPickerDraft) => void;
};

type ChatModelPickerDraftContext = {
  draft?: ChatModelPickerDraft;
  sessionKey: string;
};

const chatModelPickerDraftContexts = new WeakMap<object, ChatModelPickerDraftContext>();

function resolveChatModelPickerDraftStore(
  scope: object,
  sessionKey: string,
): ChatModelPickerDraftStore {
  let context = chatModelPickerDraftContexts.get(scope);
  if (!context || context.sessionKey !== sessionKey) {
    context = { sessionKey };
    chatModelPickerDraftContexts.set(scope, context);
  }
  const activeContext = context;
  return {
    delete: () => {
      activeContext.draft = undefined;
    },
    get: () => activeContext.draft,
    set: (draft) => {
      activeContext.draft = draft;
    },
  };
}

const CHAT_MODEL_PROVIDER_LABELS: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  google: "Google",
  "github-copilot": "GitHub",
  openai: "OpenAI",
  opencode: "OpenCode",
  openrouter: "OpenRouter",
};

const CHAT_MODEL_PROVIDER_GROUP_ALIASES: Readonly<Record<string, string>> = {
  "google-gemini-cli": "google",
  "opencode-go": "opencode",
  "opencode-zen": "opencode",
};

function normalizeChatModelProviderGroupId(provider: string): string {
  const normalized = normalizeChatModelProviderId(provider);
  return CHAT_MODEL_PROVIDER_GROUP_ALIASES[normalized] ?? normalized;
}

const CHAT_MODEL_PROVIDER_ICON_NAMES = new Set([
  "abacus",
  "alibaba",
  "amp",
  "antigravity",
  "augment",
  "bedrock",
  "chutes",
  "claude",
  "clawrouter",
  "codebuff",
  "codex",
  "commandcode",
  "copilot",
  "crof",
  "crossmodel",
  "cursor",
  "deepgram",
  "deepseek",
  "devin",
  "doubao",
  "elevenlabs",
  "factory",
  "gemini",
  "grok",
  "groq",
  "jetbrains",
  "kilo",
  "kimi",
  "kiro",
  "litellm",
  "llmproxy",
  "manus",
  "mimo",
  "minimax",
  "mistral",
  "ollama",
  "opencode",
  "opencodego",
  "openrouter",
  "perplexity",
  "poe",
  "qoder",
  "sakana",
  "stepfun",
  "synthetic",
  "t3chat",
  "venice",
  "vertexai",
  "warp",
  "windsurf",
  "zai",
  "zed",
]);

const CHAT_MODEL_PROVIDER_ICON_ALIASES: Readonly<Record<string, string>> = {
  anthropic: "claude",
  "amazon-bedrock": "bedrock",
  "aws-bedrock": "bedrock",
  google: "gemini",
  "google-gemini-cli": "gemini",
  "github-copilot": "copilot",
  openai: "codex",
  "opencode-go": "opencodego",
  "opencode-zen": "opencode",
  xai: "grok",
  "vertex-ai": "vertexai",
  "z-ai": "zai",
};

function formatChatModelProviderLabel(provider: string): string {
  const known = CHAT_MODEL_PROVIDER_LABELS[provider];
  if (known) {
    return known;
  }
  return formatRawChatModelProviderLabel(provider);
}

function formatRawChatModelProviderLabel(provider: string): string {
  return provider
    .split(/[-_]+/u)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function resolveChatModelProviderIcon(provider: string): string | null {
  const normalized = normalizeChatModelProviderId(provider);
  const icon = CHAT_MODEL_PROVIDER_ICON_ALIASES[normalized] ?? normalized;
  return CHAT_MODEL_PROVIDER_ICON_NAMES.has(icon) ? icon : null;
}

function renderChatModelProviderIcon(provider: string) {
  const icon = resolveChatModelProviderIcon(provider);
  if (!icon) {
    return html`
      <span
        class="chat-controls__provider-icon chat-controls__provider-icon--fallback"
        aria-hidden="true"
      >
        ${formatChatModelProviderLabel(provider).charAt(0)}
      </span>
    `;
  }
  const iconUrl = inferControlUiPublicAssetPath(`provider-icons/ProviderIcon-${icon}.svg`);
  return html`
    <span
      class="chat-controls__provider-icon"
      data-provider-icon=${icon}
      style=${`--provider-icon-url: url("${iconUrl}")`}
      aria-hidden="true"
    ></span>
  `;
}

type CatalogLookupIndex = {
  length: number;
  byQualified: Map<string, ModelCatalogEntry[]>;
  byId: Map<string, ModelCatalogEntry[]>;
  availableRoutes: Map<string, ModelCatalogEntry>;
  presentationCache: {
    selected: string;
    map: Map<string, { rank: number; label: string }>;
  } | null;
};

const catalogLookupCache = new WeakMap<readonly ModelCatalogEntry[], CatalogLookupIndex>();

function getCatalogLookupIndex(catalog: readonly ModelCatalogEntry[]): CatalogLookupIndex {
  const cached = catalogLookupCache.get(catalog);
  if (cached && cached.length === catalog.length) {
    return cached;
  }
  const byQualified = new Map<string, ModelCatalogEntry[]>();
  const byId = new Map<string, ModelCatalogEntry[]>();
  const availableRoutes = new Map<string, ModelCatalogEntry>();
  for (const entry of catalog) {
    const normalizedId = entry.id.trim().toLowerCase();
    const normalizedProvider = normalizeChatModelProviderId(entry.provider);
    const qualifiedKey = `${normalizedProvider}/${normalizedId}`;
    const qList = byQualified.get(qualifiedKey);
    if (qList) {
      qList.push(entry);
    } else {
      byQualified.set(qualifiedKey, [entry]);
    }
    const idList = byId.get(normalizedId);
    if (idList) {
      idList.push(entry);
    } else {
      byId.set(normalizedId, [entry]);
    }
    if (entry.available !== false) {
      availableRoutes.set(qualified(entry).toLowerCase(), entry);
    }
  }
  const built: CatalogLookupIndex = {
    length: catalog.length,
    byQualified,
    byId,
    availableRoutes,
    presentationCache: null,
  };
  catalogLookupCache.set(catalog, built);
  return built;
}

function resolveChatModelProvider(
  value: string,
  catalog: ModelCatalogEntry[],
  fallbackValue = "",
  providerHint = "",
): string {
  const modelRef = (value || fallbackValue).trim();
  const normalizedModelRef = modelRef.toLowerCase();
  const index = getCatalogLookupIndex(catalog);
  const qualifiedCatalogEntry = index.byQualified.get(normalizedModelRef)?.[0];
  if (qualifiedCatalogEntry) {
    return normalizeChatModelProviderGroupId(qualifiedCatalogEntry.provider);
  }
  const idMatches = index.byId.get(normalizedModelRef) ?? [];
  const normalizedHint = normalizeChatModelProviderId(providerHint);
  const hintOwnsRawId = idMatches.some(
    (entry) => normalizeChatModelProviderId(entry.provider) === normalizedHint,
  );
  if (normalizedHint && (idMatches.length === 0 || hintOwnsRawId)) {
    return normalizeChatModelProviderGroupId(normalizedHint);
  }
  if (idMatches.length === 1) {
    return normalizeChatModelProviderGroupId(idMatches[0]?.provider ?? "");
  }
  const separator = modelRef.indexOf("/");
  if (separator > 0) {
    return normalizeChatModelProviderGroupId(modelRef.slice(0, separator));
  }
  return "other";
}

function resolveChatModelTarget(params: {
  catalog: ModelCatalogEntry[];
  defaultModel: string;
  modelOptions: ChatModelProviderOption[];
  value: string;
}): { model: string | undefined; provider: string | undefined } {
  const targetValue = params.value || params.defaultModel;
  if (!targetValue) {
    return { model: undefined, provider: undefined };
  }
  const option = params.modelOptions.find((entry) => entry.value === params.value);
  const provider = option?.provider ?? resolveChatModelProvider(targetValue, params.catalog);
  const normalizedProvider = normalizeChatModelProviderGroupId(provider);
  const normalizedValue = targetValue.trim().toLowerCase();
  const catalogEntry = params.catalog.find((entry) => {
    const entryProvider = normalizeChatModelProviderId(entry.provider);
    const entryProviderGroup = normalizeChatModelProviderGroupId(entry.provider);
    const entryId = entry.id.trim().toLowerCase();
    return (
      entryProviderGroup === normalizedProvider &&
      (entryId === normalizedValue || `${entryProvider}/${entryId}` === normalizedValue)
    );
  });
  if (catalogEntry) {
    return {
      model: catalogEntry.id,
      provider: catalogEntry.provider,
    };
  }
  const separator = normalizedValue.indexOf("/");
  const qualifiedProvider =
    separator > 0 ? normalizeChatModelProviderGroupId(normalizedValue.slice(0, separator)) : "";
  return {
    model:
      separator > 0 && qualifiedProvider === normalizedProvider
        ? targetValue.slice(separator + 1)
        : targetValue,
    provider,
  };
}

function resolveDraftFastMode(value: ChatFastModeSelectValue): GatewaySessionRow["fastMode"] {
  if (value === "auto") {
    return "auto";
  }
  if (value === "on") {
    return true;
  }
  if (value === "off") {
    return false;
  }
  return undefined;
}

function applyChatModelPickerDraft(params: {
  catalog: ModelCatalogEntry[];
  defaultModel: string;
  draft: ChatModelPickerDraft | undefined;
  modelOptions: ChatModelProviderOption[];
  sessionKey: string;
  sessionsResult: SessionsListResult | null;
}): SessionsListResult | null {
  if (!params.draft || !params.sessionsResult) {
    return params.sessionsResult;
  }
  const draft = params.draft;
  const sessionsResult = params.sessionsResult;
  const target = resolveChatModelTarget({
    catalog: params.catalog,
    defaultModel: params.defaultModel,
    modelOptions: params.modelOptions,
    value: draft.modelValue,
  });
  const fastMode = resolveDraftFastMode(draft.fastModeValue);
  return {
    ...sessionsResult,
    sessions: sessionsResult.sessions.map((row) =>
      row.key === params.sessionKey
        ? Object.assign({}, row, {
            model: target.model,
            modelProvider: target.provider,
            thinkingLevel: draft.thinkingValue || undefined,
            fastMode,
            effectiveFastMode: fastMode,
          })
        : row,
    ),
  };
}

function ensureChatModelPickerDraft(
  draftStore: ChatModelPickerDraftStore,
  params: {
    fastModeValue: ChatFastModeSelectValue;
    modelValue: string;
    sessionKey: string;
    thinkingValue: string;
  },
): ChatModelPickerDraft {
  const existing = draftStore.get();
  if (existing) {
    return existing;
  }
  const draft: ChatModelPickerDraft = {
    fastModeValue: params.fastModeValue,
    initialFastModeValue: params.fastModeValue,
    initialModelValue: params.modelValue,
    initialThinkingValue: params.thinkingValue,
    modelValue: params.modelValue,
    saving: false,
    thinkingValue: params.thinkingValue,
  };
  draftStore.set(draft);
  return draft;
}

function resolveChatModelPickerLabel(
  value: string,
  fallbackLabel: string,
  catalog: ModelCatalogEntry[],
): string {
  const trimmedValue = value.trim().toLowerCase();
  const separator = trimmedValue.indexOf("/");
  const normalizedValue =
    separator > 0
      ? `${normalizeChatModelProviderId(trimmedValue.slice(0, separator))}/${trimmedValue.slice(
          separator + 1,
        )}`
      : trimmedValue;
  if (!normalizedValue) {
    return fallbackLabel;
  }
  const matches = getCatalogLookupIndex(catalog).byQualified.get(normalizedValue) ?? [];
  const entry =
    matches.find((candidate) => candidate.provider.trim().toLowerCase() === "openai") ?? matches[0];
  if (entry && normalizeChatModelProviderId(entry.provider) === "openai") {
    return entry.name.trim() || fallbackLabel;
  }
  return fallbackLabel;
}

function selectChatModelProvider(event: MouseEvent, provider: string): void {
  event.preventDefault();
  event.stopPropagation();
  const menu = (event.currentTarget as HTMLElement).closest(
    ".chat-controls__inline-select-menu--combined",
  );
  if (!(menu instanceof HTMLElement)) {
    return;
  }
  menu.querySelectorAll<HTMLElement>("[data-chat-model-provider]").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      button.dataset.chatModelProvider === provider ? "true" : "false",
    );
  });
  menu.querySelectorAll<HTMLElement>("[data-chat-model-provider-group]").forEach((group) => {
    group.hidden = group.dataset.chatModelProviderGroup !== provider;
  });
}

type ModelControlsGuardState = {
  latest: ChatModelControlsProps;
  proxied: ChatModelControlsProps;
  catalogRef: ModelCatalogEntry[] | null;
  sig: string;
  token: number;
};

const modelControlsGuardCache = new WeakMap<object, ModelControlsGuardState>();

function activeSessionSignature(props: ChatModelControlsProps): string {
  const row = props.sessionsResult?.sessions.find((entry) => entry.key === props.sessionKey);
  const defaults = props.sessionsResult?.defaults;
  const running = props.sending || Boolean(props.activeRunId) || props.stream !== null;
  const storage = getSafeLocalStorage();
  const tierChoice = storage?.getItem(`pinkie:effort-choice:v1:${props.sessionKey}`) ?? "";
  const enhance = storage?.getItem(`laolao:reasoning-enhance:v1:${props.sessionKey}`) ?? "";
  const mode =
    typeof document !== "undefined" ? (document.documentElement.dataset.laolaoMode ?? "") : "";
  return [
    props.sessionKey,
    props.agentDefaultModel ?? "",
    props.connected ? 1 : 0,
    props.gatewayAvailable ? 1 : 0,
    props.loading ? 1 : 0,
    props.sending ? 1 : 0,
    props.modelSwitching ? 1 : 0,
    props.modelsLoading ? 1 : 0,
    running ? 1 : 0,
    props.modelOverrides?.[props.sessionKey] ?? "",
    props.modelCatalog.length,
    props.sessionsResult ? 1 : 0,
    row?.model ?? "",
    row?.modelProvider ?? "",
    row?.thinkingLevel ?? "",
    String(row?.fastMode ?? ""),
    String(row?.effectiveFastMode ?? ""),
    row?.reasoningLevel ?? "",
    row?.archived ? 1 : 0,
    defaults?.model ?? "",
    defaults?.modelProvider ?? "",
    defaults?.thinkingLevel ?? "",
    String(defaults?.fastMode ?? ""),
    pinkieSurfaceActive() ? 1 : 0,
    pinkieTiersActive() ? 1 : 0,
    mode,
    tierChoice,
    enhance,
  ].join("\u001f");
}

export function renderChatModelControls(props: ChatModelControlsProps) {
  const draftStore = resolveChatModelPickerDraftStore(props.draftScope, props.sessionKey);
  const draft = draftStore.get();
  if (!props.draftScope) {
    return renderChatModelControlsInner(props, draftStore);
  }
  let holder = modelControlsGuardCache.get(props.draftScope);
  if (!holder) {
    const state: ModelControlsGuardState = {
      latest: props,
      proxied: props,
      catalogRef: null,
      sig: "",
      token: 0,
    };
    state.proxied = new Proxy(props, {
      get(_target, key) {
        if (key === "onRequestUpdate") {
          return () => state.latest.onRequestUpdate?.();
        }
        if (key === "onFastModeSelect") {
          return (next: ChatFastModeSelectValue, targetSessionKey: string) =>
            state.latest.onFastModeSelect?.(next, targetSessionKey);
        }
        if (key === "onModelSelect") {
          return (next: string, targetSessionKey: string) =>
            state.latest.onModelSelect?.(next, targetSessionKey);
        }
        if (key === "onThinkingSelect") {
          return (next: string, targetSessionKey: string) =>
            state.latest.onThinkingSelect?.(next, targetSessionKey);
        }
        return Reflect.get(state.latest, key);
      },
    });
    holder = state;
    modelControlsGuardCache.set(props.draftScope, holder);
  } else {
    holder.latest = props;
  }
  const sig = activeSessionSignature(props);
  if (draft !== undefined || holder.catalogRef !== props.modelCatalog || holder.sig !== sig) {
    holder.catalogRef = props.modelCatalog;
    holder.sig = sig;
    holder.token += 1;
  }
  const currentHolder = holder;
  return guard([currentHolder.token], () =>
    renderChatModelControlsInner(currentHolder.proxied, draftStore),
  );
}

function renderChatModelControlsInner(
  props: ChatModelControlsProps,
  draftStore: ChatModelPickerDraftStore,
) {
  const {
    currentOverride,
    defaultSelectable,
    defaultModel,
    defaultLabel,
    options: selectOptions,
  } = resolveChatModelSelectState({
    agentDefaultModel: props.agentDefaultModel,
    chatModelCatalog: props.modelCatalog,
    modelOverrides: props.modelOverrides ?? {},
    sessionKey: props.sessionKey,
    sessionsResult: props.sessionsResult,
  });
  const committedThinking = resolveChatThinkingSelectState({
    catalog: props.modelCatalog,
    sessionKey: props.sessionKey,
    sessionsResult: props.sessionsResult,
  });
  const committedFastMode = resolveChatFastModeSelectState({
    activeRunId: props.activeRunId,
    catalog: props.modelCatalog,
    connected: props.connected,
    currentModelOverride: currentOverride,
    gatewayAvailable: props.gatewayAvailable,
    loading: props.loading,
    sending: props.sending,
    sessionKey: props.sessionKey,
    sessionsResult: props.sessionsResult,
    stream: props.stream,
  });
  const activeSession = props.sessionsResult?.sessions.find((row) => row.key === props.sessionKey);
  const currentProviderHint = activeSession?.modelProvider ?? "";
  const defaultProviderHint = props.sessionsResult?.defaults?.modelProvider ?? "";
  const canonicalDefaultLabel = resolveChatModelPickerLabel(
    defaultModel,
    defaultLabel,
    props.modelCatalog,
  );
  const pickerDefaultLabel =
    defaultModel && canonicalDefaultLabel !== defaultLabel
      ? `Default (${canonicalDefaultLabel})`
      : defaultLabel;
  const modelOptions: ChatModelProviderOption[] = [
    ...(defaultSelectable
      ? [
          {
            value: "",
            label: pickerDefaultLabel,
            provider: resolveChatModelProvider(
              "",
              props.modelCatalog,
              defaultModel,
              defaultProviderHint,
            ),
          },
        ]
      : []),
    ...selectOptions.map((option) => ({
      value: option.value,
      label: resolveChatModelPickerLabel(option.value, option.label, props.modelCatalog),
      provider: resolveChatModelProvider(
        option.value,
        props.modelCatalog,
        "",
        option.value === currentOverride ? currentProviderHint : "",
      ),
    })),
  ];
  const committedModelLabel =
    modelOptions.find((entry) => entry.value === currentOverride)?.label ??
    resolveChatModelPickerLabel(
      currentOverride,
      currentOverride || pickerDefaultLabel,
      props.modelCatalog,
    );
  const sessionModel = activeSession?.model?.trim();
  const sessionRoute = resolvePreferredServerChatModelValue(
    sessionModel,
    currentProviderHint,
    props.modelCatalog,
  );
  // As in the legacy session fallback, show the model name alone. Keep the
  // qualified route for selection and never use an old session name for an override.
  const nativeModelLabel =
    sessionModel &&
    sessionRoute.toLowerCase() === currentOverride.toLowerCase() &&
    !props.modelCatalog.some(
      (entry) =>
        entry.available !== false &&
        qualified(entry).toLowerCase() === currentOverride.toLowerCase(),
    )
      ? sessionModel
      : committedModelLabel;
  const committedThinkingLabel =
    committedThinking.currentOverride === ""
      ? committedThinking.defaultLabel
      : (committedThinking.options.find(
          (entry) => entry.value === committedThinking.currentOverride,
        )?.label ?? committedThinking.currentOverride);
  const draft = draftStore.get();
  const selectedModelValue = draft?.modelValue ?? currentOverride;
  const draftSessionsResult = applyChatModelPickerDraft({
    catalog: props.modelCatalog,
    defaultModel,
    draft,
    modelOptions,
    sessionKey: props.sessionKey,
    sessionsResult: props.sessionsResult,
  });
  const thinking = draft
    ? resolveChatThinkingSelectState({
        catalog: props.modelCatalog,
        sessionKey: props.sessionKey,
        sessionsResult: draftSessionsResult,
      })
    : committedThinking;
  const fastMode = draft
    ? {
        ...resolveChatFastModeSelectState({
          activeRunId: props.activeRunId,
          catalog: props.modelCatalog,
          connected: props.connected,
          currentModelOverride: selectedModelValue,
          gatewayAvailable: props.gatewayAvailable,
          loading: props.loading,
          sending: props.sending,
          sessionKey: props.sessionKey,
          sessionsResult: draftSessionsResult,
          stream: props.stream,
        }),
        currentOverride: draft.fastModeValue,
      }
    : committedFastMode;
  // The thinking level stays adjustable while a run is going (the gateway says
  // where it starts); the model does not.
  const running = props.sending || Boolean(props.activeRunId) || props.stream !== null;
  const effortDisabled =
    !props.connected ||
    props.loading ||
    props.modelSwitching ||
    (props.modelsLoading && selectOptions.length === 0) ||
    !props.gatewayAvailable;
  const disabled = effortDisabled || running;
  const thinkingBlocked = !props.connected || props.loading || !props.gatewayAvailable;
  const thinkingDisabled =
    thinkingBlocked || (thinking.options.length === 0 && thinking.currentOverride === "");
  const catalogReady =
    props.connected &&
    props.gatewayAvailable &&
    !props.modelsLoading &&
    (props.sessionsResult !== null || props.modelCatalog.length > 0);
  return renderChatModelReasoningSelect({
    catalog: props.modelCatalog,
    catalogReady,
    catalogAvailable: props.connected && props.gatewayAvailable,
    disabled,
    draftStore,
    effortDisabled,
    fastMode,
    modelOptions,
    running,
    initialFastModeValue: committedFastMode.currentOverride,
    initialModelValue: currentOverride,
    initialThinkingValue: committedThinking.currentOverride,
    onRequestUpdate: props.onRequestUpdate,
    selectedModelValue,
    selectedThinkingValue: thinking.currentOverride,
    sessionKey: props.sessionKey,
    thinkingBlocked,
    thinkingDefaultValue: thinking.defaultValue,
    thinkingDisabled,
    thinkingOptions: [{ value: "", label: thinking.defaultLabel }, ...thinking.options],
    triggerModelLabel: committedModelLabel,
    nativeModelLabel,
    triggerThinkingLabel: committedThinkingLabel,
    onFastModeSelect: async (next, targetSessionKey) =>
      props.onFastModeSelect?.(next, targetSessionKey),
    onModelSelect: async (next, targetSessionKey) => props.onModelSelect?.(next, targetSessionKey),
    onThinkingSelect: async (next, targetSessionKey) =>
      props.onThinkingSelect?.(next, targetSessionKey),
  });
}

function formatCombinedPickerModelLabel(label: string): string {
  const match = /^Default \((.+)\)$/u.exec(label);
  return match?.[1] ?? label;
}

function formatCombinedPickerModelOptionLabel(
  option: ChatModelProviderOption,
  selected: boolean,
): string {
  const label =
    option.value === "" && selected ? formatCombinedPickerModelLabel(option.label) : option.label;
  const providerPrefixes = [
    formatRawChatModelProviderLabel(option.provider),
    formatChatModelProviderLabel(option.provider),
  ].toSorted((left, right) => right.length - left.length);
  for (const prefix of providerPrefixes) {
    if (label.toLowerCase().startsWith(`${prefix.toLowerCase()} `)) {
      return label.slice(prefix.length + 1);
    }
  }
  return label;
}

function formatCombinedPickerThinkingLabel(label: string): string {
  return label.replace(/^Inherited:\s*/u, "");
}

// Product themes paint stock provider browsers and rows. The native catalog uses
// its own scroll surface; reset it for pointer and keyboard (synthesized click)
// filter changes before the tab handler consumes the event.
const resetNativeCatalogScroll = {
  capture: true,
  handleEvent(event: Event) {
    if (
      event.target instanceof Element &&
      event.target.closest("[data-pinkie-model-filter]") &&
      event.currentTarget instanceof HTMLElement
    ) {
      const list = event.currentTarget.querySelector<HTMLElement>(".chat-controls__model-options");
      if (list) {
        list.scrollTop = 0;
      }
    }
  },
};

/** Move focus only when the closing picker owned it before the close. */
export function closeChatModelPicker(details: HTMLDetailsElement | null): void {
  if (!details?.open) {
    return;
  }
  const owned = details.contains(details.ownerDocument.activeElement);
  details.open = false;
  if (owned && details.isConnected) {
    const effort = details.nextElementSibling;
    const opener =
      details.dataset.clePickerView === "effort" &&
      effort instanceof HTMLButtonElement &&
      effort.matches("[data-cle-effort-trigger]") &&
      !effort.disabled
        ? effort
        : details.querySelector("summary");
    opener?.focus({ preventScroll: true });
  }
}

function effortFrame(tier: string): string {
  const known = ["off", "minimal", "low", "medium", "high", "xhigh", "adaptive", "max", "ultra"];
  return `/laolao-reasoning-frame-${known.includes(tier) ? tier : "off"}.png`;
}

function renderChatModelReasoningSelect(params: {
  catalog: readonly ModelCatalogEntry[];
  catalogReady: boolean;
  catalogAvailable: boolean;
  draftStore: ChatModelPickerDraftStore;
  effortDisabled: boolean;
  fastMode: ChatFastModeSelectState;
  disabled: boolean;
  running: boolean;
  initialFastModeValue: ChatFastModeSelectValue;
  initialModelValue: string;
  initialThinkingValue: string;
  modelOptions: ChatModelProviderOption[];
  selectedModelValue: string;
  selectedThinkingValue: string;
  sessionKey: string;
  thinkingBlocked: boolean;
  thinkingDefaultValue: string;
  thinkingDisabled: boolean;
  thinkingOptions: ChatModelSelectOption[];
  triggerModelLabel: string;
  nativeModelLabel: string;
  triggerThinkingLabel: string;
  onFastModeSelect: (value: ChatFastModeSelectValue, sessionKey: string) => Promise<unknown>;
  onModelSelect: (value: string, sessionKey: string) => Promise<unknown>;
  onRequestUpdate?: () => void;
  onThinkingSelect: (value: string, sessionKey: string) => Promise<unknown>;
}) {
  const {
    catalog,
    disabled,
    draftStore,
    effortDisabled,
    fastMode,
    running,
    initialFastModeValue,
    initialModelValue,
    initialThinkingValue,
    modelOptions,
    selectedModelValue,
    selectedThinkingValue,
    sessionKey,
    thinkingBlocked,
    thinkingDefaultValue,
    thinkingOptions,
    triggerModelLabel,
    nativeModelLabel,
    triggerThinkingLabel,
    onFastModeSelect,
    onModelSelect,
    onRequestUpdate,
    onThinkingSelect,
  } = params;
  const displayOptions = foldChatModelOptions(modelOptions, catalog);
  const selectedFamily = familyForModelRef(catalog, selectedModelValue);
  const familyKey = selectedFamily ? `${selectedFamily.provider}/${selectedFamily.canonical}` : "";
  const draftNow = draftStore.get();
  const nativeStops = thinkingOptions.filter((option) => option.value !== "");
  const familyStops = selectedFamily
    ? ((draftNow?.familyStopsKey === familyKey ? draftNow.familyStops : undefined) ??
      familySliderStops(selectedFamily, nativeStops, formatThinkingOverrideLabel))
    : null;
  // The trigger names the committed model's family (not its endpoint) and the tier it implies.
  const committedFamily = initialModelValue ? familyForModelRef(catalog, initialModelValue) : null;
  const committedTier = committedFamily
    ? familyTierFor({
        family: committedFamily,
        catalog,
        modelRef: initialModelValue,
        thinkingValue: initialThinkingValue,
        thinkingDefault: thinkingDefaultValue,
      })
    : "";
  const triggerModel = formatCombinedPickerModelLabel(committedFamily?.label ?? triggerModelLabel);
  const triggerThinking = formatCombinedPickerThinkingLabel(
    committedFamily && !initialThinkingValue && committedTier
      ? formatThinkingOverrideLabel(committedTier)
      : triggerThinkingLabel,
  );
  const triggerTitle = `${triggerModel} · ${triggerThinking}`;
  const triggerLabel = triggerTitle;
  const nine =
    pinkieTiersActive() && (familyStops !== null || nativeStops.length > 1)
      ? resolveNineTier({
          catalog,
          selectedModelValue,
          selectedThinkingValue,
          thinkingDefaultValue,
          nativeStops,
          familyStops,
          family: selectedFamily,
          storage: getSafeLocalStorage(),
          sessionKey,
          draftTier: draftNow?.tier,
          ignoreStoredTier: Boolean(draftNow?.resetTierChoice),
          metre: document.documentElement.getAttribute("data-laolao-mode") === "metre",
        })
      : null;
  const sliderStops = nine?.stops ?? familyStops ?? nativeStops;
  // A family slider moves between endpoints, so it stays usable even when the current
  // endpoint is fixed and exposes no native levels of its own.
  const thinkingDisabled = familyStops ? thinkingBlocked : params.thinkingDisabled;
  const familyTier =
    selectedFamily && familyStops
      ? familyTierFor({
          family: selectedFamily,
          catalog,
          modelRef: selectedModelValue,
          thinkingValue: selectedThinkingValue,
          thinkingDefault: thinkingDefaultValue,
        })
      : "";
  const familyTierIndex = familyStops ? familyStops.findIndex((s) => s.value === familyTier) : -1;
  const defaultStopIndex = sliderStops.findIndex((option) => option.value === thinkingDefaultValue);
  const hasThinkingOverride = nine
    ? nine.explicit || selectedThinkingValue !== "" || familyTierIndex >= 0
    : selectedThinkingValue !== "" || familyTierIndex >= 0;
  const overrideStopIndex = nine
    ? sliderStops.findIndex((option) => option.value === nine.tier)
    : familyTierIndex >= 0
      ? familyTierIndex
      : sliderStops.findIndex((option) => option.value === selectedThinkingValue);
  const sliderIndex = Math.max(hasThinkingOverride ? overrideStopIndex : defaultStopIndex, 0);
  const sliderUnanchored = !hasThinkingOverride && defaultStopIndex < 0;
  // A family slider routes the model to the endpoint that carries the tier (and sets the
  // level that endpoint implies) instead of only writing the thinking level.
  const applyFamilyTier = (draft: ChatModelPickerDraft, tier: string) => {
    if (nine) {
      const picked = selectNineTier({
        catalog,
        selectedModelValue: draft.modelValue || selectedModelValue,
        selectedThinkingValue,
        thinkingDefaultValue,
        nativeValues: nine.wireValues,
        tier,
      });
      draft.modelValue = picked.model;
      draft.thinkingValue = picked.thinking;
      draft.tier = tier;
      return;
    }
    if (!selectedFamily || !familyStops) {
      draft.thinkingValue = tier;
      return;
    }
    draft.familyStops ??= familyStops;
    draft.familyStopsKey ??= familyKey;
    const patched = applyChatModelOptionSelection({
      catalog,
      thinkingValue: tier,
      value: familyKey,
      family: familyKey,
    });
    draft.modelValue = patched.model;
    draft.thinkingValue = patched.thinkingValue;
  };
  const sliderFillPercent = (index: number) =>
    sliderStops.length > 1 ? (index / (sliderStops.length - 1)) * 100 : 0;
  const defaultLevelLabel = formatThinkingOverrideLabel(thinkingDefaultValue);
  const selectedThinkingOption = thinkingOptions.find(
    (option) => option.value === selectedThinkingValue,
  );
  const reasoningValueLabel = hasThinkingOverride
    ? formatCombinedPickerThinkingLabel(
        nine
          ? (sliderStops[overrideStopIndex]?.label ?? formatThinkingOverrideLabel(nine.tier))
          : familyStops && familyTierIndex >= 0
            ? (familyStops[familyTierIndex]?.label ?? formatThinkingOverrideLabel(familyTier))
            : (selectedThinkingOption?.label ?? formatThinkingOverrideLabel(selectedThinkingValue)),
      )
    : `Default (${defaultLevelLabel})`;
  const onSliderDrag = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const stop = sliderStops[Number(input.value)];
    if (!stop) {
      return;
    }
    const draft = ensureChatModelPickerDraft(draftStore, {
      fastModeValue: initialFastModeValue,
      modelValue: initialModelValue,
      sessionKey,
      thinkingValue: initialThinkingValue,
    });
    applyFamilyTier(draft, stop.value);
    input.style.setProperty("--reasoning-fill", `${sliderFillPercent(Number(input.value))}%`);
    onRequestUpdate?.();
  };
  const onSliderCommit = (event: Event) => {
    if (thinkingDisabled) {
      return;
    }
    const input = event.currentTarget as HTMLInputElement;
    const stop = sliderStops[Number(input.value)];
    if (!stop || (!familyStops && !nine && stop.value === selectedThinkingValue)) {
      return;
    }
    const draft = ensureChatModelPickerDraft(draftStore, {
      fastModeValue: initialFastModeValue,
      modelValue: initialModelValue,
      sessionKey,
      thinkingValue: initialThinkingValue,
    });
    applyFamilyTier(draft, stop.value);
    onRequestUpdate?.();
  };
  const onUnanchoredSliderClick = (event: MouseEvent) => {
    const input = event.currentTarget as HTMLInputElement;
    if (!sliderUnanchored || Number(input.value) !== sliderIndex) {
      return;
    }
    onSliderCommit(event);
  };
  const onUnanchoredSliderKeyDown = (event: KeyboardEvent) => {
    if (!sliderUnanchored || !["Home", "ArrowLeft", "ArrowDown", "PageDown"].includes(event.key)) {
      return;
    }
    onSliderCommit(event);
  };
  const showReasoning = sliderStops.length > 0;
  const onlyStop = sliderStops.length === 1 ? sliderStops[0] : undefined;
  const effectiveThinkingValue = selectedThinkingValue || thinkingDefaultValue;
  const onlyStopSelected = onlyStop?.value === effectiveThinkingValue;
  const showReasoningPanel = showReasoning || fastMode.options.length > 0;
  const shouldDisableSave = () => {
    const draft = draftStore.get();
    return Boolean(
      effortDisabled ||
      draft?.saving ||
      // A model picked from the list waits for the run; a tier that routes to
      // a sibling endpoint saves and starts with the next message.
      (running && draft && draft.modelValue !== draft.initialModelValue && !draft.familyStops) ||
      (draft && draft.thinkingValue !== draft.initialThinkingValue && thinkingDisabled) ||
      (draft && draft.fastModeValue !== draft.initialFastModeValue && fastMode.disabled),
    );
  };
  const providerGroups = new Map<string, Array<FoldedModelOption<ChatModelProviderOption>>>();
  for (const option of displayOptions) {
    if (option.value === "") {
      continue;
    }
    const existing = providerGroups.get(option.provider);
    if (existing) {
      existing.push(option);
    } else {
      providerGroups.set(option.provider, [option]);
    }
  }
  const defaultModelOption = displayOptions.find((option) => option.value === "");
  const orderedProviderGroups = [...providerGroups];
  const defaultProviderIndex = orderedProviderGroups.findIndex(
    ([provider]) => provider === defaultModelOption?.provider,
  );
  if (defaultProviderIndex > 0) {
    const [defaultProviderGroup] = orderedProviderGroups.splice(defaultProviderIndex, 1);
    if (defaultProviderGroup) {
      orderedProviderGroups.unshift(defaultProviderGroup);
    }
  }
  const selectedModelProvider =
    displayOptions[findFoldedOptionIndex(displayOptions, selectedModelValue)]?.provider ??
    displayOptions[0]?.provider ??
    "other";
  const selectedProvider =
    selectedModelValue === ""
      ? (orderedProviderGroups[0]?.[0] ?? selectedModelProvider)
      : selectedModelProvider;
  const pickerDraft = draftStore.get();
  const nativeOwner = pinkieSurfaceActive();
  const nativeTriggerModel =
    committedFamily?.label ?? formatCombinedPickerModelLabel(nativeModelLabel);
  const nativeTriggerBrand = nativeOwner
    ? surfaceBrand(initialModelValue || defaultModelOption?.provider || nativeTriggerModel)
    : undefined;
  const view = pickerDraft?.view === "effort" ? "effort" : "model";
  const displayTier = nine?.tier || sliderStops[sliderIndex]?.value || "off";
  const artworkStop =
    nativeOwner && nine ? nine.stops.find((stop) => stop.value === displayTier) : undefined;
  const materialTier = artworkStop?.value;
  const tempo =
    materialTier &&
    typeof document !== "undefined" &&
    document.documentElement.dataset.laolaoMode === "metre"
      ? tempoOf(materialTier)
      : null;
  const tempoStyle = styleMap(tempo ? { "--metre-tempo-period": tempoPeriod(tempo) } : {});
  const tempoMeta = tempo
    ? `${tempo.bpm ? `♩ = ${tempo.bpm}` : "♩ ≈"} · ${artworkStop?.label ?? materialTier}`
    : nothing;
  const nativeDraftChanged = Boolean(
    pickerDraft &&
    (pickerDraft.modelValue !== pickerDraft.initialModelValue ||
      pickerDraft.thinkingValue !== pickerDraft.initialThinkingValue ||
      pickerDraft.fastModeValue !== pickerDraft.initialFastModeValue ||
      pickerDraft.tier !== undefined),
  );
  const openEffort = (event: MouseEvent) => {
    const button = event.currentTarget as HTMLButtonElement;
    const details = button.previousElementSibling;
    if (!(details instanceof HTMLDetailsElement) || !nativeOwner || effortDisabled) {
      return;
    }
    if (details.open && view === "effort") {
      closeChatModelPicker(details);
      return;
    }
    ensureChatModelPickerDraft(draftStore, {
      fastModeValue: initialFastModeValue,
      modelValue: initialModelValue,
      sessionKey,
      thinkingValue: initialThinkingValue,
    }).view = "effort";
    details.open = true;
    onRequestUpdate?.();
    if (event.detail === 0) {
      requestAnimationFrame(() => {
        if (details.open && button.ownerDocument.activeElement === button) {
          details
            .querySelector<HTMLInputElement>("[data-chat-thinking-slider]:not(:disabled)")
            ?.focus({ preventScroll: true });
        }
      });
    }
  };
  // The stock picker adds session/default fallbacks to its options. The Pinkie
  // catalog lists only providers that actually advertise an available route.
  // An unlisted current route is still shown in the trigger, not as a new choice.
  const catalogIndex = getCatalogLookupIndex(catalog);
  const availableRoutes = catalogIndex.availableRoutes;
  // Label and rank advertised options using the same family-aware catalog
  // presentation as Settings and the legacy picker. Do not use this list to
  // add or remove routes: the native availability check remains authoritative.
  let surfacePresentation: Map<string, { rank: number; label: string }>;
  if (!nativeOwner) {
    surfacePresentation = new Map();
  } else if (catalogIndex.presentationCache?.selected === selectedModelValue) {
    surfacePresentation = catalogIndex.presentationCache.map;
  } else {
    const built = new Map(
      groupedPresentationModels(toModelLikes(catalog), selectedModelValue).map((entry, rank) => [
        qualified(entry).toLowerCase(),
        { rank, label: entry.name || entry.id },
      ]),
    );
    catalogIndex.presentationCache = { selected: selectedModelValue, map: built };
    surfacePresentation = built;
  }
  const optionRank = (option: FoldedModelOption<ChatModelProviderOption>) =>
    surfacePresentation.get(option.value.toLowerCase())?.rank ?? Number.MAX_SAFE_INTEGER;
  const surfaceOptions = nativeOwner
    ? displayOptions
        .filter((option) => availableRoutes.has(option.value.toLowerCase()))
        .toSorted((a, b) => optionRank(a) - optionRank(b))
    : [];
  const surface = resolveModelSurface({
    sessionKey,
    catalogState: params.catalogAvailable
      ? params.catalogReady
        ? "settled"
        : "loading"
      : "unavailable",
    rows: surfaceOptions.map((option) => {
      const selected = option.sources.includes(selectedModelValue);
      const source = selected ? selectedModelValue : option.value;
      return {
        value: option.value,
        label:
          surfacePresentation.get(option.value.toLowerCase())?.label ??
          formatCombinedPickerModelOptionLabel(option, selected),
        providerLabel: formatChatModelProviderLabel(option.provider),
        sources: option.sources,
        route: source,
        contextWindow: availableRoutes.get(source.toLowerCase())?.contextWindow,
        disabled,
      };
    }),
    selected:
      surfaceOptions.find((option) => option.sources.includes(selectedModelValue))?.value ?? "",
    confirmed:
      !pickerDraft ||
      (!pickerDraft.saving && pickerDraft.modelValue === pickerDraft.initialModelValue),
    onRequestUpdate,
  });
  const renderModelOption = (entry: FoldedModelOption<ChatModelProviderOption>) => {
    const selected = entry.sources.includes(selectedModelValue);
    const surfaceRow = surface?.row(entry.value);
    const modelLabel = surfaceRow?.label ?? formatCombinedPickerModelOptionLabel(entry, selected);
    const button = html`
      <button
        class=${surfaceRow
          ? "chat-controls__native-model-option"
          : `chat-controls__inline-select-option chat-controls__combined-model-option ${selected ? "chat-controls__inline-select-option--selected" : ""}`}
        data-chat-model-option=${entry.value}
        data-pinkie-brand=${surfaceRow?.brand ?? nothing}
        data-pinkie-context=${surfaceRow?.context ?? nothing}
        data-pinkie-family=${nativeOwner && entry.family ? entry.value : nothing}
        title=${surfaceRow?.title ?? nothing}
        aria-label=${surfaceRow
          ? `${modelLabel}，模型来源 ${selected ? selectedModelValue : entry.value}`
          : nothing}
        style=${surfaceRow ? surfaceRowStyle(surfaceRow) : nothing}
        ?hidden=${surfaceRow?.hidden ?? false}
        ?data-pinkie-filter-hidden=${surfaceRow?.hidden ?? false}
        ?data-chat-model-highlighted=${surfaceRow?.highlighted ?? false}
        role="option"
        aria-selected=${selected ? "true" : "false"}
        type="button"
        ?disabled=${disabled}
        @click=${(event: MouseEvent) => {
          event.stopPropagation();
          if (disabled || selected) {
            event.preventDefault();
            return;
          }
          const draft = ensureChatModelPickerDraft(draftStore, {
            fastModeValue: initialFastModeValue,
            modelValue: initialModelValue,
            sessionKey,
            thinkingValue: initialThinkingValue,
          });
          const patched = applyChatModelOptionSelection({
            catalog,
            thinkingValue: draft.thinkingValue,
            value: entry.value,
            family: entry.family ? entry.value : "",
          });
          draft.modelValue = patched.model;
          draft.thinkingValue = patched.thinkingValue;
          // A different model gets its own slider ladder.
          draft.familyStops = undefined;
          draft.familyStopsKey = undefined;
          if (nativeOwner) {
            draft.tier = undefined;
            draft.resetTierChoice = patched.model !== draft.initialModelValue;
          }
          onRequestUpdate?.();
        }}
      >
        ${surfaceRow
          ? modelLabel
          : html`
              <span class="chat-controls__model-option-copy">
                <span class="chat-controls__model-option-title">${modelLabel}</span>
                <span class="chat-controls__model-option-provider">
                  ${formatChatModelProviderLabel(entry.provider)}
                </span>
              </span>
              <span
                class="chat-controls__inline-select-check"
                aria-hidden="true"
                ?hidden=${!selected}
              >
                ${icons.check}
              </span>
            `}
      </button>
    `;
    // The native catalog already announces the qualified route and exposes it
    // via title. A second, custom hover balloon would obscure adjacent options.
    return surfaceRow
      ? button
      : html`<div class="chat-controls__combined-model">
          <openclaw-tooltip .content=${modelLabel}>${button}</openclaw-tooltip>
        </div>`;
  };
  const renderedGroups = surface && !catalog.length ? [] : orderedProviderGroups;
  return html`
    <details
      class="chat-controls__session chat-controls__inline-select chat-controls__model"
      ?data-cle-native-model-picker=${nativeOwner}
      data-pinkie-fallback-ready=${nativeOwner ? (params.catalogReady ? "1" : "0") : nothing}
      data-cle-picker-view=${nativeOwner ? view : nothing}
      data-pinkie-material=${materialTier ?? nothing}
      data-pinkie-outside-material=${materialTier ?? nothing}
      @keydown=${(event: KeyboardEvent) => {
        const details = event.currentTarget as HTMLDetailsElement;
        if (
          event.key !== "Escape" ||
          !details.open ||
          event.defaultPrevented ||
          event.isComposing ||
          !nativeOwner
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        closeChatModelPicker(details);
      }}
      @toggle=${(event: Event) => {
        const details = event.currentTarget as HTMLDetailsElement;
        if (details.open) {
          if (nativeOwner && !draftStore.get()) {
            resetModelSurfaceSearch(sessionKey);
            onRequestUpdate?.();
          }
          ensureChatModelPickerDraft(draftStore, {
            fastModeValue: initialFastModeValue,
            modelValue: initialModelValue,
            sessionKey,
            thinkingValue: initialThinkingValue,
          });
          return;
        }
        const draft = draftStore.get();
        if (!draft?.saving) {
          draftStore.delete();
          onRequestUpdate?.();
        }
      }}
    >
      <summary
        class="chat-controls__inline-select-trigger ${disabled
          ? "chat-controls__inline-select-trigger--disabled"
          : ""}"
        data-chat-model-select="true"
        data-chat-thinking-select="true"
        data-chat-select-value=${selectedModelValue}
        data-chat-thinking-value=${selectedThinkingValue}
        data-chat-thinking-disabled=${thinkingDisabled ? "true" : "false"}
        data-pinkie-brand=${nativeTriggerBrand ?? nothing}
        style=${styleMap(nativeTriggerBrand ? brandIconStyle(nativeTriggerBrand) : {})}
        aria-label=${`${t("chat.selectors.model")}, ${t("chat.selectors.thinkingLevel")}: ${nativeOwner ? `${nativeTriggerModel} · ${triggerThinking}` : triggerTitle}`}
        aria-disabled=${disabled ? "true" : "false"}
        @click=${(event: MouseEvent) => {
          if (disabled) {
            event.preventDefault();
            return;
          }
          const summary = event.currentTarget as HTMLElement;
          const details = summary.closest("details");
          if (nativeOwner && details?.open && view === "effort") {
            event.preventDefault();
            const draft = draftStore.get();
            if (draft) {
              draft.view = "model";
            }
            onRequestUpdate?.();
          }
          if (nativeOwner && event.detail === 0 && (!details?.open || view === "effort")) {
            // The summary's default activation opens details after this listener.
            requestAnimationFrame(() => {
              if (details?.open && summary.ownerDocument.activeElement === summary) {
                details.querySelector<HTMLInputElement>(".chat-controls__model-search")?.focus({
                  preventScroll: true,
                });
              }
            });
          }
        }}
      >
        ${nativeOwner
          ? html`<span
              class="chat-controls__inline-select-label pinkie-trigger-label"
              aria-hidden="true"
              ><span class="pinkie-external-model-name" title=${nativeTriggerModel}
                >${nativeTriggerModel}</span
              ></span
            >`
          : html`<span class="chat-controls__inline-select-label">${triggerLabel}</span>`}
        <span class="chat-controls__inline-select-icon" aria-hidden="true">
          ${icons.chevronDown}
        </span>
      </summary>
      <div
        class="chat-controls__inline-select-menu ${nativeOwner
          ? "chat-controls__inline-select-menu--native"
          : "chat-controls__inline-select-menu--combined"}"
        aria-label=${t("chat.selectors.model")}
        data-pinkie-picker-surface=${surface ? "1" : nothing}
        aria-busy=${nativeOwner ? String(!params.catalogReady) : nothing}
        ?data-pinkie-keyboard=${surface?.keyboard ?? false}
        @click=${nativeOwner ? resetNativeCatalogScroll : nothing}
        @pointerdown=${() => surface?.onPointerDown()}
        ${nativePickerLayout(nativeOwner, view)}
      >
        ${surface?.head ?? nothing}
        <div
          class=${surface ? "chat-controls__model-options" : "chat-controls__model-browser"}
          ?hidden=${surface?.view.visible === 0}
        >
          <div class="chat-controls__provider-list" aria-label=${t("sessionsView.provider")}>
            <div class="chat-controls__inline-select-section-label">
              ${t("sessionsView.provider")}
            </div>
            ${repeat(
              renderedGroups,
              ([provider]) => provider,
              ([provider]) => {
                const active = provider === selectedProvider;
                return html`
                  <button
                    class="chat-controls__provider-option"
                    data-chat-model-provider=${provider}
                    type="button"
                    aria-pressed=${active ? "true" : "false"}
                    @click=${(event: MouseEvent) => selectChatModelProvider(event, provider)}
                  >
                    ${renderChatModelProviderIcon(provider)}
                    <span>${formatChatModelProviderLabel(provider)}</span>
                  </button>
                `;
              },
            )}
          </div>
          <div class="chat-controls__provider-models">
            ${surface
              ? repeat(
                  displayOptions
                    .filter((entry) => surface.row(entry.value) !== undefined)
                    .toSorted(
                      (a, b) =>
                        (surface.row(a.value)?.order ?? 0) - (surface.row(b.value)?.order ?? 0),
                    ),
                  (entry) => entry.value,
                  renderModelOption,
                )
              : html` ${repeat(
                  renderedGroups,
                  ([provider]) => provider,
                  ([provider, options]) => html`
                    <div
                      class="chat-controls__provider-model-group"
                      data-chat-model-provider-group=${provider}
                      aria-label=${`${formatChatModelProviderLabel(provider)} models`}
                      ?hidden=${surface
                        ? !options.some((entry) => surface.row(entry.value)?.hidden === false)
                        : provider !== selectedProvider}
                    >
                      ${repeat(
                        options,
                        (entry) => entry.value,
                        (entry) => renderModelOption(entry),
                      )}
                    </div>
                  `,
                )}`}
          </div>
        </div>
        ${surface?.empty ?? nothing}
        ${showReasoningPanel
          ? html`
              <div
                class="chat-controls__reasoning-panel"
                data-metre-tempo-level=${tempo?.level ?? nothing}
                style=${tempoStyle}
              >
                ${nativeOwner && nine
                  ? keyed(
                      displayTier,
                      html`<div
                        class="cle-native-model-picker__frame"
                        aria-hidden="true"
                        data-tier=${displayTier}
                        style=${`--cle-picker-frame: url("${effortFrame(displayTier)}")`}
                      ></div>`,
                    )
                  : nothing}
                ${running
                  ? html`<p class="chat-controls__live-note">
                      正在回答：改的档位从下一步或下一条消息起用
                    </p>`
                  : nothing}
                ${showReasoning
                  ? html`
                      <div class="chat-controls__reasoning-head">
                        <div class="chat-controls__reasoning-heading">
                          <span class="chat-controls__inline-select-section-label">Reasoning</span>
                          <button
                            class="chat-controls__reasoning-default"
                            data-chat-thinking-option=""
                            type="button"
                            aria-label=${`Use default reasoning (${defaultLevelLabel})`}
                            ?disabled=${thinkingDisabled || !hasThinkingOverride}
                            @click=${(event: MouseEvent) => {
                              event.stopPropagation();
                              if (thinkingDisabled || !hasThinkingOverride) {
                                event.preventDefault();
                                return;
                              }
                              const draft = ensureChatModelPickerDraft(draftStore, {
                                fastModeValue: initialFastModeValue,
                                modelValue: initialModelValue,
                                sessionKey,
                                thinkingValue: initialThinkingValue,
                              });
                              draft.thinkingValue = "";
                              draft.tier = "";
                              onRequestUpdate?.();
                            }}
                          >
                            (Default is ${defaultLevelLabel})
                          </button>
                        </div>
                        <span
                          class=${materialTier
                            ? "chat-controls__reasoning-value pinkie-reasoning-current"
                            : "chat-controls__reasoning-value"}
                          data-metre-tempo=${tempo?.name ?? nothing}
                          data-metre-meta=${tempoMeta}
                          >${artworkStop?.label ?? reasoningValueLabel}</span
                        >
                      </div>
                      ${sliderStops.length > 1
                        ? html`
                            <div class="chat-controls__reasoning-slider">
                              ${nativeOwner && nine
                                ? html` <span
                                    class="cle-native-model-picker__stops"
                                    aria-hidden="true"
                                  >
                                    ${repeat(
                                      sliderStops,
                                      (stop) => stop.value,
                                      (stop, index) => html` <span
                                        data-route=${nine.routes[stop.value] ?? "native"}
                                        ?data-covered=${index <= sliderIndex}
                                        style=${`--cle-picker-stop: ${(index / (sliderStops.length - 1)) * 100}%`}
                                      >
                                      </span>`,
                                    )}
                                  </span>`
                                : nothing}
                              <div
                                class="chat-controls__reasoning-dots"
                                ?data-cle-custom-stops=${nativeOwner && Boolean(nine)}
                                aria-hidden="true"
                              >
                                ${sliderStops.map(
                                  (stop, index) =>
                                    html`<span
                                      class="chat-controls__reasoning-dot ${index ===
                                      defaultStopIndex
                                        ? "chat-controls__reasoning-dot--default"
                                        : ""}"
                                      data-stop=${stop.value}
                                      data-pinkie-route=${nine?.routes[stop.value] ?? nothing}
                                    ></span>`,
                                )}
                              </div>
                              <input
                                class="chat-controls__reasoning-range ${hasThinkingOverride
                                  ? ""
                                  : "chat-controls__reasoning-range--inherit"} ${sliderUnanchored
                                  ? "chat-controls__reasoning-range--unanchored"
                                  : ""}"
                                type="range"
                                min="0"
                                max=${sliderStops.length - 1}
                                step="1"
                                .value=${String(sliderIndex)}
                                style=${`--reasoning-fill: ${sliderFillPercent(sliderIndex)}%`}
                                data-chat-thinking-slider="true"
                                data-pinkie-native-values=${nine
                                  ? nine.wireValues.join(",")
                                  : nothing}
                                data-pinkie-route-values=${nativeOwner
                                  ? (selectedFamily?.endpointLevels.join(",") ?? "")
                                  : nothing}
                                title=${nine?.tooltip || nothing}
                                data-chat-thinking-values=${sliderStops
                                  .map((stop) => stop.value)
                                  .join(",")}
                                aria-label=${t("chat.selectors.thinkingLevel")}
                                aria-valuetext=${nine?.tooltip || reasoningValueLabel}
                                ?disabled=${thinkingDisabled}
                                @input=${onSliderDrag}
                                @change=${onSliderCommit}
                                @click=${onUnanchoredSliderClick}
                                @keydown=${onUnanchoredSliderKeyDown}
                              />
                            </div>
                            <div class="chat-controls__reasoning-scale" aria-hidden="true">
                              <span>${t("chat.modelPicker.faster")}</span>
                              <span>${t("chat.modelPicker.smarter")}</span>
                            </div>
                          `
                        : onlyStop
                          ? html`
                              <button
                                class="chat-controls__reasoning-option ${onlyStopSelected
                                  ? "chat-controls__reasoning-option--selected"
                                  : ""}"
                                data-chat-thinking-option=${onlyStop.value}
                                type="button"
                                aria-pressed=${onlyStopSelected ? "true" : "false"}
                                ?disabled=${thinkingDisabled}
                                @click=${(event: MouseEvent) => {
                                  event.stopPropagation();
                                  if (thinkingDisabled || onlyStopSelected) {
                                    event.preventDefault();
                                    return;
                                  }
                                  const draft = ensureChatModelPickerDraft(draftStore, {
                                    fastModeValue: initialFastModeValue,
                                    modelValue: initialModelValue,
                                    sessionKey,
                                    thinkingValue: initialThinkingValue,
                                  });
                                  draft.thinkingValue = onlyStop.value;
                                  onRequestUpdate?.();
                                }}
                              >
                                <span>${onlyStop.label}</span>
                                ${onlyStopSelected
                                  ? html`
                                      <span
                                        class="chat-controls__inline-select-check"
                                        aria-hidden="true"
                                      >
                                        ${icons.check}
                                      </span>
                                    `
                                  : ""}
                              </button>
                            `
                          : ""}
                    `
                  : ""}
                <div class="chat-controls__inline-select-section-label">Speed</div>
                <div
                  class="chat-controls__reasoning-options chat-controls__reasoning-options--speed"
                  role="group"
                  aria-label="Speed"
                >
                  ${repeat(
                    fastMode.options,
                    (speed) => speed.value,
                    (speed) => {
                      const speedValue = speed.value as ChatFastModeSelectValue;
                      const speedSelected = speedValue === fastMode.currentOverride;
                      return html`
                        <button
                          class="chat-controls__reasoning-option ${speedSelected
                            ? "chat-controls__reasoning-option--selected"
                            : ""}"
                          data-chat-speed-option=${speed.value}
                          aria-pressed=${speedSelected ? "true" : "false"}
                          type="button"
                          ?disabled=${fastMode.disabled}
                          @click=${(event: MouseEvent) => {
                            event.stopPropagation();
                            if (fastMode.disabled) {
                              event.preventDefault();
                              return;
                            }
                            const draft = ensureChatModelPickerDraft(draftStore, {
                              fastModeValue: initialFastModeValue,
                              modelValue: initialModelValue,
                              sessionKey,
                              thinkingValue: initialThinkingValue,
                            });
                            draft.fastModeValue = speedValue;
                            const currentButton = event.currentTarget as HTMLButtonElement;
                            currentButton
                              .closest(".chat-controls__reasoning-options--speed")
                              ?.querySelectorAll<HTMLButtonElement>("[data-chat-speed-option]")
                              .forEach((button) => {
                                const selected =
                                  button.dataset.chatSpeedOption === draft.fastModeValue;
                                button.setAttribute("aria-pressed", selected ? "true" : "false");
                                button.classList.toggle(
                                  "chat-controls__reasoning-option--selected",
                                  selected,
                                );
                              });
                            onRequestUpdate?.();
                          }}
                        >
                          <span>${speed.label}</span>
                        </button>
                      `;
                    },
                  )}
                </div>
              </div>
            `
          : ""}
        <div
          class="chat-controls__picker-actions"
          ?data-cle-pristine=${nativeOwner && !nativeDraftChanged}
        >
          ${defaultModelOption
            ? html`
                <button
                  class="btn btn--sm chat-controls__use-default-model"
                  type="button"
                  ?disabled=${disabled || draftStore.get()?.saving || selectedModelValue === ""}
                  @click=${(event: MouseEvent) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (disabled || draftStore.get()?.saving || selectedModelValue === "") {
                      return;
                    }
                    const draft = ensureChatModelPickerDraft(draftStore, {
                      fastModeValue: initialFastModeValue,
                      modelValue: initialModelValue,
                      sessionKey,
                      thinkingValue: initialThinkingValue,
                    });
                    draft.modelValue = "";
                    if (nativeOwner) {
                      draft.tier = undefined;
                      draft.familyStops = undefined;
                      draft.familyStopsKey = undefined;
                      draft.resetTierChoice = draft.initialModelValue !== "";
                    }
                    onRequestUpdate?.();
                  }}
                >
                  ${t("chat.modelPicker.useDefaultModel")}
                </button>
              `
            : ""}
          <button
            class="btn btn--sm chat-controls__discard"
            type="button"
            ?disabled=${draftStore.get()?.saving}
            @click=${(event: MouseEvent) => {
              event.preventDefault();
              event.stopPropagation();
              draftStore.delete();
              const details = (event.currentTarget as HTMLElement).closest("details");
              if (nativeOwner) {
                closeChatModelPicker(details);
              } else {
                details?.removeAttribute("open");
              }
              onRequestUpdate?.();
            }}
          >
            ${t("chat.modelPicker.discard")}
          </button>
          <button
            class="btn btn--sm primary"
            type="button"
            ?disabled=${shouldDisableSave()}
            @click=${async (event: MouseEvent) => {
              event.preventDefault();
              event.stopPropagation();
              if (shouldDisableSave()) {
                return;
              }
              const details = (event.currentTarget as HTMLElement).closest("details");
              const draft = ensureChatModelPickerDraft(draftStore, {
                fastModeValue: initialFastModeValue,
                modelValue: initialModelValue,
                sessionKey,
                thinkingValue: initialThinkingValue,
              });
              if (draft.saving) {
                return;
              }
              draft.saving = true;
              if (nativeOwner) {
                closeChatModelPicker(details);
              } else {
                details?.removeAttribute("open");
              }
              onRequestUpdate?.();
              try {
                if (draft.modelValue !== draft.initialModelValue) {
                  const switched = await onModelSelect(draft.modelValue, sessionKey);
                  if (switched === false) {
                    return;
                  }
                  // Mirrors the old model-option reset, but only after the
                  // requested model was actually committed. Discard or a
                  // rejected model change keeps the previous model's choice.
                  if (nativeOwner && draft.resetTierChoice) {
                    setEnhancement(getSafeLocalStorage(), sessionKey, "");
                  }
                }
                if (draft.thinkingValue !== draft.initialThinkingValue) {
                  const switched = await onThinkingSelect(draft.thinkingValue, sessionKey);
                  if (switched === false) {
                    return;
                  }
                }
                if (draft.fastModeValue !== draft.initialFastModeValue) {
                  const switched = await onFastModeSelect(draft.fastModeValue, sessionKey);
                  if (switched === false) {
                    return;
                  }
                }
                if (nine && draft.tier !== undefined) {
                  // The tier is the user's choice; the wire level is what was just sent.
                  const storage = getSafeLocalStorage();
                  const enhanced = draft.tier === "max" || draft.tier === "ultra";
                  setEnhancement(storage, sessionKey, enhanced ? draft.tier : "");
                  saveTierChoice(
                    storage,
                    sessionKey,
                    draft.tier
                      ? { tier: draft.tier, model: draft.modelValue, backend: draft.thinkingValue }
                      : null,
                  );
                }
                draftStore.delete();
              } finally {
                const current = draftStore.get();
                if (current === draft) {
                  current.saving = false;
                }
                onRequestUpdate?.();
              }
            }}
          >
            ${t("common.save")}
          </button>
        </div>
      </div>
    </details>
    ${nativeOwner && showReasoningPanel
      ? html`<button
          type="button"
          class=${materialTier
            ? "cle-native-model-picker__switch pinkie-effort-trigger"
            : "cle-native-model-picker__switch"}
          data-pinkie-material=${materialTier ?? nothing}
          data-metre-tempo-level=${tempo?.level ?? nothing}
          style=${styleMap(tempo ? { "--metre-tempo-period": tempoPeriod(tempo) } : {})}
          data-cle-effort-trigger
          aria-label=${`思考强度：${reasoningValueLabel}`}
          aria-expanded=${view === "effort" ? "true" : "false"}
          ?disabled=${effortDisabled}
          @click=${openEffort}
          @keydown=${(event: KeyboardEvent) => {
            const button = event.currentTarget as HTMLButtonElement;
            const details = button.previousElementSibling;
            if (
              event.key === "Escape" &&
              !event.isComposing &&
              view === "effort" &&
              details instanceof HTMLDetailsElement &&
              details.open
            ) {
              event.preventDefault();
              event.stopPropagation();
              closeChatModelPicker(details);
            }
          }}
        >
          ${artworkStop
            ? html`<span
                class="pinkie-external-tier"
                data-pinkie-tier-label
                data-metre-tempo=${tempo?.name ?? nothing}
                data-metre-meta=${tempoMeta}
                >${artworkStop.label}</span
              >`
            : (nine?.stops[sliderIndex]?.label ?? reasoningValueLabel)}
        </button>`
      : nothing}
  `;
}
