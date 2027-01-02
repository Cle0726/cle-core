// Control UI chat module implements grouped render behavior.
import { html, nothing } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { until } from "lit/directives/until.js";
import { splitMentionRefs } from "../../../../../src/shared/chat-mention-refs.js";
import type { ModelCatalogEntry } from "../../../api/types.ts";
import { resolveLocalUserName } from "../../../app/user-identity.ts";
import { renderCopyAsMarkdownButton, renderCopyButton } from "../../../components/copy-button.ts";
import { icons, type IconName } from "../../../components/icons.ts";
import {
  toSanitizedMarkdownHtml,
  type MarkdownMention,
  type MarkdownRenderOptions,
} from "../../../components/markdown.ts";
import { t } from "../../../i18n/index.ts";
import type { AssistantIdentity } from "../../../lib/assistant-identity.ts";
import type {
  ChatItem,
  MessageContentItem,
  MessageGroup,
  NormalizedMessage,
  ToolCard,
} from "../../../lib/chat/chat-types.ts";
import {
  extractRawText,
  extractThinkingCached,
  formatReasoningMarkdown,
} from "../../../lib/chat/message-extract.ts";
import {
  isStandaloneToolMessageForDisplay,
  normalizeMessage,
} from "../../../lib/chat/message-normalizer.ts";
import { normalizeRoleForGrouping } from "../../../lib/chat/message-normalizer.ts";
import {
  extractToolCardsCached,
  formatDistinctCollapsedToolSummaryText,
  formatCollapsedToolPreviewText,
  formatCollapsedToolSummaryText,
  isToolCardError,
} from "../../../lib/chat/tool-cards.ts";
import type { EmbedSandboxMode } from "../../../lib/chat/tool-display.ts";
import { resolveToolDisplay } from "../../../lib/chat/tool-display.ts";
import { resolveUiHourCycleOptions } from "../../../lib/format.ts";
import { formatCompactTokenCount } from "../../../lib/format.ts";
import { openExternalUrlSafe } from "../../../lib/open-external-url.ts";
import { stripThinkingTags } from "../../../lib/strip-thinking-tags.ts";
import "../../../components/tooltip.ts";
import { detectTextDirection } from "../../../lib/text-direction.ts";
import { getSafeLocalStorage } from "../../../local-storage.ts";
import {
  askAnswerPlainCopyText,
  parseAskAnswer,
  type ParsedAskAnswer,
} from "../ask-user-helpers.ts";
import { renderChatAvatar } from "../chat-avatar.ts";
import type { CheckpointButtonView } from "../checkpoint-native.ts";
import { findDeepThinkTier } from "../deep-think-helpers.ts";
import {
  entryIdOf,
  isReadonlySessionKey,
  joinMessagesMarkdown,
  markdownToPlainText,
} from "../message-actions-helpers.ts";
import type { MessageActionsRuntime } from "../message-actions-runtime.ts";
import { formatChatModelLabel } from "../model-display.ts";
import { localizedToolDetail } from "../phrases.ts";
import { parseUserQuotedReply, type ParsedUserQuotedReply } from "../reply-quote-helpers.ts";
import { STREAM_CURSOR_CLASS } from "../stream-fx.ts";
import { hasLegacyToolStreamOwner } from "../tool-stream-bridge.ts";
import {
  resolveToolRowKind,
  shouldShowToolLiveBadge,
  shouldRenderToolStreamFooter,
  summarizeToolKinds,
} from "../tool-stream-display.ts";
import type { SidebarContent } from "./chat-sidebar.ts";
import {
  renderExpandedToolCardContent,
  renderRawOutputToggle,
  renderToolCard,
  renderToolPreview,
  renderToolStreamRowDecor,
  resolveCollapsedToolDetail,
  shouldToggleSelectableDisclosure,
} from "./chat-tool-cards.ts";
import { renderToolDiffStat, toolCardDiff } from "./chat-tool-diff.ts";
import { checkpointHitFor, renderCheckpointButton } from "./checkpoint-view.ts";
import { renderNativeAssistantActions } from "./message-actions-view.ts";
import { renderStreamingText } from "./streaming-markdown-view.ts";

function renderChatIcon(name: string) {
  return icons[name as IconName] ?? icons.zap;
}

type AssistantAttachmentAvailability =
  | { status: "checking" }
  | { status: "available"; mediaTicket?: string; mediaTicketExpiresAt?: number }
  | { status: "unavailable"; reason: string; checkedAt: number };
type PairingQrExpiryNotice = {
  title: string;
  reason: string;
};
type PairingQrExpiryRefreshTimer = {
  expiresAtMs: number;
  onRequestUpdate: () => void;
  timer: ReturnType<typeof setTimeout>;
};

const assistantAttachmentAvailabilityCache = new Map<string, AssistantAttachmentAvailability>();
const assistantAttachmentRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pairingQrExpiryRefreshTimers = new Map<string, PairingQrExpiryRefreshTimer>();
const ASSISTANT_ATTACHMENT_UNAVAILABLE_RETRY_MS = 5_000;
const ASSISTANT_ATTACHMENT_MEDIA_TICKET_REFRESH_SKEW_MS = 30_000;
let assistantAttachmentAvailabilityRenderVersion = 0;

type ChatTimestampDisplay = {
  label: string;
  title: string;
  dateTime: string;
};

// Every repaint formats the time under every message, and toLocaleString builds a
// formatter per call. The text only depends on these three, so keep it.
const chatTimestampCache = new Map<string, ChatTimestampDisplay>();
const CHAT_TIMESTAMP_CACHE_LIMIT = 2_000;

export function formatChatTimestampForDisplay(timestamp: number): ChatTimestampDisplay {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) {
    return {
      label: "Unknown date",
      title: "Unknown date",
      dateTime: "",
    };
  }

  const hourCycle = resolveUiHourCycleOptions();
  const key = `${timestamp}|${date.getTimezoneOffset()}|${JSON.stringify(hourCycle)}`;
  const cached = chatTimestampCache.get(key);
  if (cached) {
    return cached;
  }
  if (chatTimestampCache.size >= CHAT_TIMESTAMP_CACHE_LIMIT) {
    chatTimestampCache.clear();
  }
  const display = {
    label: date.toLocaleString([], {
      ...hourCycle,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }),
    title: date.toLocaleString([], {
      ...hourCycle,
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "short",
    }),
    dateTime: date.toISOString(),
  };
  chatTimestampCache.set(key, display);
  return display;
}

function renderChatTimestamp(timestamp: number, interactive = false) {
  const display = formatChatTimestampForDisplay(timestamp);
  return html`
    <time
      class="chat-group-timestamp"
      datetime=${display.dateTime}
      title=${interactive ? nothing : display.title}
    >
      ${display.label}
    </time>
  `;
}

function resolveMessageMetaDetails(target: EventTarget | null): HTMLDetailsElement | null {
  if (target instanceof HTMLDetailsElement) {
    return target;
  }
  return target instanceof HTMLElement
    ? target.closest<HTMLDetailsElement>("details.msg-meta")
    : null;
}

function previewMessageMeta(event: PointerEvent | FocusEvent) {
  const details = resolveMessageMetaDetails(event.currentTarget);
  if (!details || details.open || ("pointerType" in event && event.pointerType === "touch")) {
    return;
  }
  details.dataset.preview = "true";
  details.open = true;
}

function closeMessageMetaPreview(event: PointerEvent | FocusEvent) {
  const details = resolveMessageMetaDetails(event.currentTarget);
  if (!details || details.dataset.preview !== "true" || details.matches(":hover, :focus-within")) {
    return;
  }
  delete details.dataset.preview;
  details.open = false;
}

function pinMessageMetaPreview(event: MouseEvent) {
  const details = resolveMessageMetaDetails(event.currentTarget);
  if (details?.dataset.preview !== "true") {
    return;
  }
  event.preventDefault();
  delete details.dataset.preview;
}

export function resetAssistantAttachmentAvailabilityCacheForTest() {
  assistantAttachmentAvailabilityCache.clear();
  bumpAssistantAttachmentAvailabilityRenderVersion();
  for (const timer of assistantAttachmentRefreshTimers.values()) {
    clearTimeout(timer);
  }
  assistantAttachmentRefreshTimers.clear();
  for (const { timer } of pairingQrExpiryRefreshTimers.values()) {
    clearTimeout(timer);
  }
  pairingQrExpiryRefreshTimers.clear();
  for (const blobUrl of managedImageBlobUrlResolvedCache.values()) {
    URL.revokeObjectURL(blobUrl);
  }
  managedImageBlobUrlCache.clear();
  managedImageBlobUrlResolvedCache.clear();
  managedImageBlobUrlMissCache.clear();
}

export function getAssistantAttachmentAvailabilityRenderVersion(): number {
  return assistantAttachmentAvailabilityRenderVersion;
}

function bumpAssistantAttachmentAvailabilityRenderVersion() {
  assistantAttachmentAvailabilityRenderVersion =
    (assistantAttachmentAvailabilityRenderVersion + 1) % Number.MAX_SAFE_INTEGER;
}

function setAssistantAttachmentAvailability(
  cacheKey: string,
  availability: AssistantAttachmentAvailability,
) {
  assistantAttachmentAvailabilityCache.set(cacheKey, availability);
  bumpAssistantAttachmentAvailabilityRenderVersion();
}

function deleteAssistantAttachmentAvailability(cacheKey: string) {
  if (assistantAttachmentAvailabilityCache.delete(cacheKey)) {
    bumpAssistantAttachmentAvailabilityRenderVersion();
  }
}

type ImageBlock = {
  url: string;
  openUrl?: string;
  alt?: string;
  width?: number;
  height?: number;
};

type ImageRenderOptions = {
  localMediaPreviewRoots?: readonly string[];
  basePath?: string;
  authToken?: string | null;
  onRequestUpdate?: () => void;
};

type RenderableImageBlock = ImageBlock & {
  displayUrl: string;
};

type AttachmentItem = Extract<MessageContentItem, { type: "attachment" }>;

const managedImageBlobUrlCache = new Map<string, Promise<string | null>>();
const managedImageBlobUrlResolvedCache = new Map<string, string>();
const managedImageBlobUrlMissCache = new Map<string, number>();
const MANAGED_IMAGE_BLOB_URL_MISS_RETRY_MS = 5_000;

function appendImageBlock(images: ImageBlock[], block: ImageBlock) {
  if (!images.some((entry) => entry.url === block.url && entry.alt === block.alt)) {
    images.push(block);
  }
}

function buildBase64ImageUrl(params: { data: string; mediaType?: string }): string {
  return params.data.startsWith("data:")
    ? params.data
    : `data:${params.mediaType ?? "image/png"};base64,${params.data}`;
}

function getFileExtension(url: string): string | undefined {
  const source = (() => {
    try {
      const trimmed = url.trim();
      if (/^https?:\/\//i.test(trimmed)) {
        return new URL(trimmed).pathname;
      }
    } catch {
      // Fall back to the raw path when URL parsing fails.
    }
    return url;
  })();
  const fileName = source.split(/[\\/]/).pop() ?? source;
  const match = /\.([a-zA-Z0-9]+)$/.exec(fileName);
  return match?.[1]?.toLowerCase();
}

function isImageTranscriptMediaPath(path: string, mediaType: unknown): boolean {
  if (typeof mediaType === "string" && mediaType.trim()) {
    const normalized = mediaType.trim().toLowerCase();
    if (normalized.startsWith("image/")) {
      return true;
    }
    if (normalized !== "application/octet-stream") {
      return false;
    }
  }
  const ext = getFileExtension(path);
  return (
    ext !== undefined &&
    ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "heif", "avif"].includes(ext)
  );
}

function isAudioTranscriptMediaPath(path: string, mediaType: unknown): boolean {
  if (typeof mediaType === "string" && mediaType.trim().toLowerCase().startsWith("audio/")) {
    return true;
  }
  const ext = getFileExtension(path);
  return (
    ext !== undefined &&
    ["aac", "flac", "m2a", "m4a", "mp3", "oga", "ogg", "opus", "wav"].includes(ext)
  );
}

function isVideoTranscriptMediaPath(path: string, mediaType: unknown): boolean {
  if (typeof mediaType === "string" && mediaType.trim().toLowerCase().startsWith("video/")) {
    return true;
  }
  const ext = getFileExtension(path);
  return ext !== undefined && ["m4v", "mov", "mp4", "webm"].includes(ext);
}

function labelForMediaPath(mediaPath: string): string {
  const trimmed = mediaPath.trim();
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      return parsed.pathname.split("/").pop()?.trim() || parsed.hostname || trimmed;
    }
  } catch {}
  return trimmed.split(/[\\/]/).pop()?.trim() || trimmed;
}

function extractTranscriptMediaEntries(message: unknown): Array<{
  path: string;
  mediaType: unknown;
}> {
  const m = message as Record<string, unknown>;
  const transcriptMediaPaths = Array.isArray(m.MediaPaths)
    ? m.MediaPaths.filter((value): value is string => typeof value === "string")
    : typeof m.MediaPath === "string"
      ? [m.MediaPath]
      : [];
  const transcriptMediaTypes = Array.isArray(m.MediaTypes)
    ? m.MediaTypes
    : typeof m.MediaType === "string"
      ? [m.MediaType]
      : [];
  return transcriptMediaPaths.map((mediaPath, index) => ({
    path: mediaPath,
    mediaType: transcriptMediaTypes[index],
  }));
}

function extractImages(message: unknown): ImageBlock[] {
  const m = message as Record<string, unknown>;
  const content = m.content;
  const images: ImageBlock[] = [];

  if (Array.isArray(content)) {
    for (const block of content) {
      if (typeof block !== "object" || block === null) {
        continue;
      }
      const b = block as Record<string, unknown>;

      if (b.type === "image") {
        // Handle source object format from optimistic user sends.
        const source = b.source as Record<string, unknown> | undefined;
        const imageMeta = {
          alt: typeof b.alt === "string" ? b.alt : undefined,
          openUrl: typeof b.openUrl === "string" ? b.openUrl : undefined,
          width: typeof b.width === "number" ? b.width : undefined,
          height: typeof b.height === "number" ? b.height : undefined,
        };
        if (source?.type === "base64" && typeof source.data === "string") {
          appendImageBlock(images, {
            url: buildBase64ImageUrl({
              data: source.data,
              mediaType: typeof source.media_type === "string" ? source.media_type : undefined,
            }),
            ...imageMeta,
          });
        } else if (typeof b.data === "string") {
          // Direct tool-result image block from imageResult() / read tool.
          appendImageBlock(images, {
            url: buildBase64ImageUrl({
              data: b.data,
              mediaType: typeof b.mimeType === "string" ? b.mimeType : undefined,
            }),
            ...imageMeta,
          });
        } else if (typeof b.url === "string") {
          appendImageBlock(images, { url: b.url, ...imageMeta });
        }
      } else if (b.type === "image_url") {
        // OpenAI format
        const imageUrl = b.image_url as Record<string, unknown> | undefined;
        if (typeof imageUrl?.url === "string") {
          appendImageBlock(images, { url: imageUrl.url });
        }
      } else if (b.type === "input_image") {
        const imageUrl = b.image_url;
        if (typeof imageUrl === "string") {
          appendImageBlock(images, { url: imageUrl });
        } else if (imageUrl && typeof imageUrl === "object") {
          const url = (imageUrl as Record<string, unknown>).url;
          if (typeof url === "string") {
            appendImageBlock(images, { url });
          }
        }
        const source = b.source as Record<string, unknown> | undefined;
        if (typeof source?.url === "string") {
          appendImageBlock(images, { url: source.url });
        } else if (typeof source?.data === "string") {
          appendImageBlock(images, {
            url: buildBase64ImageUrl({
              data: source.data,
              mediaType: typeof source.media_type === "string" ? source.media_type : undefined,
            }),
          });
        }
      } else if (b.type === "openclaw_pairing_qr") {
        if (isExpiredPairingQrBlock(b)) {
          continue;
        }
        const imageUrl = b.image_url;
        if (typeof imageUrl === "string") {
          appendImageBlock(images, {
            url: imageUrl,
            alt: typeof b.alt === "string" ? b.alt : undefined,
          });
        }
      }
    }
  }

  for (const { path: mediaPath, mediaType } of extractTranscriptMediaEntries(message)) {
    if (!isImageTranscriptMediaPath(mediaPath, mediaType)) {
      continue;
    }
    appendImageBlock(images, { url: mediaPath });
  }

  return images;
}

function readPairingQrExpiresAtMs(block: Record<string, unknown>): number | undefined {
  const expiresAtMs = block.expiresAtMs;
  return typeof expiresAtMs === "number" && Number.isFinite(expiresAtMs) ? expiresAtMs : undefined;
}

function isExpiredPairingQrBlock(block: Record<string, unknown>, nowMs = Date.now()): boolean {
  const expiresAtMs = readPairingQrExpiresAtMs(block);
  return expiresAtMs !== undefined && expiresAtMs <= nowMs;
}

function extractPairingQrExpiryNotices(
  message: unknown,
  nowMs = Date.now(),
): PairingQrExpiryNotice[] {
  const m = message as Record<string, unknown>;
  const content = m.content;
  if (!Array.isArray(content)) {
    return [];
  }
  const notices: PairingQrExpiryNotice[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") {
      continue;
    }
    const b = block as Record<string, unknown>;
    if (b.type === "openclaw_pairing_qr" && isExpiredPairingQrBlock(b, nowMs)) {
      notices.push({
        title: t("chat.pairingQrExpired.title"),
        reason: t("chat.pairingQrExpired.reason"),
      });
    }
  }
  return notices;
}

function resolveNearestFuturePairingQrExpiresAtMs(
  message: unknown,
  nowMs = Date.now(),
): number | undefined {
  const m = message as Record<string, unknown>;
  const content = m.content;
  if (!Array.isArray(content)) {
    return undefined;
  }
  let nearestExpiresAtMs: number | undefined;
  for (const block of content) {
    if (!block || typeof block !== "object") {
      continue;
    }
    const b = block as Record<string, unknown>;
    if (b.type !== "openclaw_pairing_qr") {
      continue;
    }
    const expiresAtMs = readPairingQrExpiresAtMs(b);
    if (expiresAtMs === undefined || expiresAtMs <= nowMs) {
      continue;
    }
    nearestExpiresAtMs =
      nearestExpiresAtMs === undefined ? expiresAtMs : Math.min(nearestExpiresAtMs, expiresAtMs);
  }
  return nearestExpiresAtMs;
}

function clearPairingQrExpiryRefreshTimer(messageKey: string) {
  const existing = pairingQrExpiryRefreshTimers.get(messageKey);
  if (!existing) {
    return;
  }
  clearTimeout(existing.timer);
  pairingQrExpiryRefreshTimers.delete(messageKey);
}

function schedulePairingQrExpiryRefresh(
  messageKey: string,
  message: unknown,
  onRequestUpdate: (() => void) | undefined,
) {
  const nowMs = Date.now();
  const expiresAtMs = resolveNearestFuturePairingQrExpiresAtMs(message, nowMs);
  const existing = pairingQrExpiryRefreshTimers.get(messageKey);
  if (!expiresAtMs || !onRequestUpdate) {
    if (existing) {
      clearPairingQrExpiryRefreshTimer(messageKey);
    }
    return;
  }
  if (existing?.expiresAtMs === expiresAtMs && existing.onRequestUpdate === onRequestUpdate) {
    return;
  }
  clearPairingQrExpiryRefreshTimer(messageKey);
  const timer = setTimeout(
    () => {
      pairingQrExpiryRefreshTimers.delete(messageKey);
      onRequestUpdate();
    },
    Math.max(0, expiresAtMs - nowMs),
  );
  pairingQrExpiryRefreshTimers.set(messageKey, { expiresAtMs, onRequestUpdate, timer });
}

// Super Pinkie patch apply-control-ui-file-delivery (v1, as baked into Pinkie's ui/runtime): a
// local file under the user's home (`/Users/<u>/`, `/home/<u>/`, `C:\Users\<u>\`, `~/`, or a
// file:// URL to one) is a deliverable. It renders as an empty `laolao-delivery-card` element
// carrying the path, kind and name; Pinkie's native layer fills it in and verifies the file.
// Inbound uploads under .openclaw/media/inbound and remote URLs keep the native rendering.
const LAOLAO_DELIVERY_MAX_CARDS = 6;

export function laolaoDeliveryPath(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  let path = value.trim();
  if (path.startsWith("file://")) {
    try {
      const url = new URL(path);
      if (url.host && url.host !== "localhost") {
        return null;
      }
      path = decodeURIComponent(url.pathname);
      if (/^\/[a-z]:\//i.test(path)) {
        path = path.slice(1);
      }
    } catch {
      return null;
    }
  }
  if (/\/\.openclaw\/media\/inbound(?:\/|$)/i.test(path.replace(/\\/g, "/"))) {
    return null;
  }
  if (
    (/^(?:\/Users\/[^/]+\/|\/home\/[^/]+\/|[a-z]:[\\/]Users[\\/][^\\/]+[\\/]|~[\\/])/i.test(path) ||
      (/^\/Volumes\/[^/]+\/.+/i.test(path) && !/^\/Volumes\/Macintosh HD(?:\/|$)/i.test(path))) &&
    !path.includes("\0")
  ) {
    return path;
  }
  return null;
}

/** Keeps every non-deliverable; deliverables are de-duplicated (case-insensitive on Windows) and capped. */
export function laolaoDeliveryAttachments(attachments: AttachmentItem[]): AttachmentItem[] {
  const seen = new Set<string>();
  let cards = 0;
  return attachments.filter((item) => {
    const path = laolaoDeliveryPath(item.attachment?.url);
    if (!path) {
      return true;
    }
    const key = /^[a-z]:/i.test(path) ? path.replace(/\\/g, "/").toLowerCase() : path;
    if (seen.has(key) || cards >= LAOLAO_DELIVERY_MAX_CARDS) {
      return false;
    }
    seen.add(key);
    cards++;
    return true;
  });
}

function extractTranscriptAttachments(message: unknown): AttachmentItem[] {
  const attachments: AttachmentItem[] = [];
  for (const { path: mediaPath, mediaType } of extractTranscriptMediaEntries(message)) {
    const isImage = isImageTranscriptMediaPath(mediaPath, mediaType);
    // Super Pinkie patch apply-control-ui-file-delivery: a local image deliverable is a card too.
    if (isImage && !laolaoDeliveryPath(mediaPath)) {
      continue;
    }
    const kind = isImage
      ? "image"
      : isAudioTranscriptMediaPath(mediaPath, mediaType)
        ? "audio"
        : isVideoTranscriptMediaPath(mediaPath, mediaType)
          ? "video"
          : "document";
    attachments.push({
      type: "attachment",
      attachment: {
        url: mediaPath,
        kind,
        label: labelForMediaPath(mediaPath),
        ...(typeof mediaType === "string" ? { mimeType: mediaType } : {}),
      },
    });
  }
  return attachments;
}

/** A contiguous run of in-flight streaming items rendered under one assistant group. */
type StreamGroupPart = Extract<ChatItem, { kind: "stream" } | { kind: "reading-indicator" }>;

type StreamGroupOptions = {
  onOpenSidebar?: (content: SidebarContent) => void;
  assistant?: AssistantIdentity;
  basePath?: string;
  authToken?: string | null;
};

function renderReadingIndicatorBubble() {
  return html`
    <div class="chat-bubble chat-reading-indicator" aria-hidden="true">
      <span class="chat-reading-indicator__dots"> <span></span><span></span><span></span> </span>
    </div>
  `;
}

// One assistant group per contiguous run of streaming items: a reply that
// arrives as several stream segments renders under a single avatar/footer
// instead of flashing a separate avatar+bubble per segment (#63956).
export function renderStreamGroup(parts: StreamGroupPart[], opts: StreamGroupOptions = {}) {
  const { onOpenSidebar, assistant, basePath, authToken } = opts;
  const name = assistant?.name ?? "Assistant";
  // Footer (sender + time) anchors to the earliest streamed segment; a run that
  // is only the reading indicator has no timestamp and therefore no footer.
  const streamStarts = parts.flatMap((part) => (part.kind === "stream" ? [part.startedAt] : []));
  const footerStartedAt = streamStarts.length > 0 ? Math.min(...streamStarts) : null;

  return html`
    <div class="chat-group assistant">
      ${renderChatAvatar("assistant", assistant, undefined, basePath, authToken)}
      <div class="chat-group-messages">
        ${parts.map((part) =>
          part.kind === "reading-indicator"
            ? renderReadingIndicatorBubble()
            : renderGroupedMessage(
                {
                  role: "assistant",
                  content: [{ type: "text", text: part.text }],
                  timestamp: part.startedAt,
                },
                part.key,
                { isStreaming: part.isStreaming, showReasoning: false },
                onOpenSidebar,
              ),
        )}
        ${footerStartedAt !== null
          ? html`
              <div class="chat-group-footer">
                <span class="chat-sender-name">${name}</span>
                ${renderChatTimestamp(footerStartedAt)}
              </div>
            `
          : nothing}
      </div>
    </div>
  `;
}

export type RenderMessageGroupOptions = {
  messageActions?: MessageActionsRuntime;
  /** K6 checkpoint: per-turn 「回到这一轮之前」 targets (null = stand down). */
  checkpoint?: CheckpointButtonView | null;
  messageActionModels?: ModelCatalogEntry[];
  precedingUserEntryId?: string;
  onOpenSidebar?: (content: SidebarContent) => void;
  sessionKey?: string;
  agentId?: string;
  showReasoning: boolean;
  showToolCalls?: boolean;
  autoExpandToolCalls?: boolean;
  /** Only the newest ordinary tool activity gets stream decorations. */
  latestToolActivityKey?: string;
  isToolMessageExpanded?: (messageId: string) => boolean | undefined;
  onToggleToolMessageExpanded?: (messageId: string, expanded?: boolean) => void;
  isToolExpanded?: (toolCardId: string) => boolean;
  onToggleToolExpanded?: (toolCardId: string) => void;
  onRequestUpdate?: () => void;
  onAssistantAttachmentLoaded?: () => void;
  assistantName?: string;
  assistantAvatar?: string | null;
  userName?: string | null;
  userAvatar?: string | null;
  basePath?: string;
  localMediaPreviewRoots?: readonly string[];
  assistantAttachmentAuthToken?: string | null;
  canvasPluginSurfaceUrl?: string | null;
  embedSandboxMode?: EmbedSandboxMode;
  allowExternalEmbedUrls?: boolean;
  contextWindow?: number | null;
  /** K6-7c: deep-think tier id from the session's thinkingLevel, for the meta badge. */
  deepThinkTier?: string | null;
  onDelete?: () => void;
  /** True while the chat pane has a run in flight; disables edit affordances. */
  isPaneBusy?: boolean;
  onEditMessage?: (detail: {
    messageKey: string;
    entryId: string;
    text: string;
  }) => void | boolean | Promise<boolean>;
};

type GroupedMessageRenderOptions = Parameters<typeof renderGroupedMessage>[2];

export function buildGroupedMessageRenderOptions(
  group: MessageGroup,
  item: MessageGroup["messages"][number],
  index: number,
  opts: RenderMessageGroupOptions,
): GroupedMessageRenderOptions {
  return {
    isStreaming: group.isStreaming && index === group.messages.length - 1,
    sessionKey: opts.sessionKey,
    agentId: opts.agentId,
    duplicateCount: item.duplicateCount ?? 1,
    showReasoning: opts.showReasoning,
    showToolCalls: opts.showToolCalls ?? true,
    turnSucceeded: group.turnSucceeded,
    autoExpandToolCalls: opts.autoExpandToolCalls ?? false,
    isToolMessageExpanded: opts.isToolMessageExpanded,
    onToggleToolMessageExpanded: opts.onToggleToolMessageExpanded,
    isToolExpanded: opts.isToolExpanded,
    onToggleToolExpanded: opts.onToggleToolExpanded,
    onRequestUpdate: opts.onRequestUpdate,
    onAssistantAttachmentLoaded: opts.onAssistantAttachmentLoaded,
    canvasPluginSurfaceUrl: opts.canvasPluginSurfaceUrl,
    basePath: opts.basePath,
    localMediaPreviewRoots: opts.localMediaPreviewRoots,
    assistantAttachmentAuthToken: opts.assistantAttachmentAuthToken,
    embedSandboxMode: opts.embedSandboxMode,
    allowExternalEmbedUrls: opts.allowExternalEmbedUrls,
    deepThinkTier: opts.deepThinkTier ?? null,
    isPaneBusy: opts.isPaneBusy,
    onEditMessage: opts.onEditMessage,
    messageActions: opts.messageActions,
  };
}

export function renderMessageGroup(group: MessageGroup, opts: RenderMessageGroupOptions) {
  const normalizedRole = normalizeRoleForGrouping(group.role);
  const assistantName = opts.assistantName ?? "Assistant";
  const resolvedUserName = resolveLocalUserName({
    name: opts.userName ?? null,
    avatar: opts.userAvatar ?? null,
  });
  const userLabel = group.senderLabel?.trim();
  const who =
    normalizedRole === "user"
      ? (userLabel ?? resolvedUserName)
      : normalizedRole === "assistant"
        ? (userLabel ?? assistantName)
        : normalizedRole === "tool"
          ? "Tool"
          : normalizedRole;
  const roleClass =
    normalizedRole === "user"
      ? "user"
      : normalizedRole === "assistant"
        ? "assistant"
        : normalizedRole === "tool"
          ? "tool"
          : "other";

  // Aggregate usage/cost/model across all messages in the group
  const meta = extractGroupMeta(group, opts.contextWindow ?? null);

  if (normalizedRole === "tool" && opts.showToolCalls === false) {
    return nothing;
  }

  if (normalizedRole === "tool" && group.messages.length > 1) {
    const cards = group.messages.flatMap((item) => extractToolCardsCached(item.message, item.key));
    const toolCount = cards.length || group.messages.length;
    const hasError = cards.some(isToolCardError) && group.turnSucceeded !== true;
    const activityDisclosureId = `activity:${group.key}`;
    const activityExpanded = opts.isToolMessageExpanded?.(activityDisclosureId) ?? hasError;
    // K6-4c: classify the rows with the shared pure module. The run-live signal
    // is cle-core's own `group.isStreaming` — the injection's
    // `__pinkieActiveChatRuns` fallback does not exist here and must not be
    // re-introduced (no new window globals).
    const decorate =
      activityExpanded &&
      (opts.latestToolActivityKey === undefined || opts.latestToolActivityKey === group.key);
    const toolKinds = (decorate ? cards : []).map((card) =>
      resolveToolRowKind(
        null,
        `${card.name} ${resolveToolDisplay({ name: card.name, args: card.args }).label ?? ""}`,
        card,
      ),
    );
    const kindSummary = summarizeToolKinds(toolKinds, { active: group.isStreaming === true });
    const showToolFooter = shouldRenderToolStreamFooter(
      decorate,
      kindSummary.count,
      typeof window !== "undefined" && hasLegacyToolStreamOwner(window),
    );
    // v2 safety: a collapsed group is never auto-expanded, so it gets no live marker.
    const toolRowLive =
      decorate &&
      shouldShowToolLiveBadge(
        Math.max(0, toolCount - 1),
        toolCount,
        true,
        group.isStreaming === true,
      );

    return html`
      <div class="chat-group tool chat-group--activity">
        ${renderChatAvatar(
          group.role,
          {
            name: assistantName,
            avatar: opts.assistantAvatar ?? null,
          },
          {
            name: opts.userName ?? null,
            avatar: opts.userAvatar ?? null,
          },
          opts.basePath,
          opts.assistantAttachmentAuthToken,
        )}
        <div class="chat-group-messages">
          <div class="chat-activity-group ${activityExpanded ? "is-open" : ""}">
            <button
              class="chat-activity-group__summary ${hasError
                ? "chat-activity-group__summary--error"
                : ""}"
              type="button"
              aria-expanded=${String(activityExpanded)}
              aria-label=${hasError
                ? `Activity: ${toolCount} tool${toolCount === 1 ? "" : "s"}, includes errors.`
                : nothing}
              @click=${(event: MouseEvent) => {
                if (shouldToggleSelectableDisclosure(event)) {
                  opts.onToggleToolMessageExpanded?.(activityDisclosureId, activityExpanded);
                }
              }}
            >
              <span class="chat-activity-group__icon">${hasError ? icons.x : icons.activity}</span>
              <span class="chat-activity-group__label"
                >Activity: ${toolCount} tool${toolCount === 1 ? "" : "s"}</span
              >
              ${decorate
                ? html`<span class="chat-activity-group__kinds">${kindSummary.text}</span>`
                : nothing}
              <span
                class="collapse-chevron ${activityExpanded ? "" : "collapse-chevron--collapsed"}"
                aria-hidden="true"
                >${icons.chevronDown}</span
              >
            </button>
            ${activityExpanded
              ? html`
                  <div class="chat-activity-group__body">
                    ${group.messages.map((item, index) =>
                      renderGroupedMessage(
                        item.message,
                        item.key,
                        {
                          ...buildGroupedMessageRenderOptions(group, item, index, opts),
                          toolRowLive: toolRowLive && index === group.messages.length - 1,
                        },
                        opts.onOpenSidebar,
                      ),
                    )}
                    ${showToolFooter
                      ? html`<div
                          class="chat-tool-stream-footer ${group.isStreaming === true
                            ? "chat-tool-stream-footer--live"
                            : ""}"
                        >
                          ${kindSummary.text}
                        </div>`
                      : nothing}
                  </div>
                `
              : nothing}
          </div>
          <div class="chat-group-footer">
            <span class="chat-sender-name">Activity</span>
            ${renderChatTimestamp(group.timestamp)}
            ${opts.onDelete ? renderDeleteButton(opts.onDelete, "right") : nothing}
          </div>
        </div>
      </div>
    `;
  }

  const messageActionDetails = group.messages.map((item) =>
    resolveMessageActionDetails(item.message, opts.onOpenSidebar),
  );
  const lastMessageIndex = group.messages.length - 1;
  const footerActionDetails = messageActionDetails[lastMessageIndex] ?? null;
  // Whole-turn copy: a multi-message turn (e.g. several assistant replies in
  // one streamed turn) copies as one block, in send order, rather than only
  // the last message.
  // K6-6c: whole-turn copy is assistant-only — multi-message user groups
  // (e.g. collapsed duplicates) should not gain a group-level copy action.
  const wholeTurnMarkdown =
    group.messages.length > 1 && normalizedRole === "assistant"
      ? joinMessagesMarkdown(group.messages.map((item) => item.message))
      : null;
  // K6-6: regenerate / model-switch-regenerate / thumbs feedback target the
  // last entry id in the assistant turn, matching the preceding user turn
  // (same pairing the Pinkie injection used before the gateway owned it).
  let assistantOwnEntryId = "";
  if (normalizedRole === "assistant") {
    for (let index = group.messages.length - 1; index >= 0; index -= 1) {
      const candidate = entryIdOf(group.messages[index]?.message);
      if (candidate) {
        assistantOwnEntryId = candidate;
        break;
      }
    }
  }
  const assistantUserEntryId = opts.precedingUserEntryId ?? "";
  const showNativeAssistantActions =
    normalizedRole === "assistant" &&
    Boolean(opts.messageActions) &&
    !group.isStreaming &&
    Boolean(assistantOwnEntryId);
  // K6 checkpoint: the turn's last assistant entry carries the button.
  const checkpointHit =
    normalizedRole === "assistant" && !group.isStreaming
      ? checkpointHitFor(
          opts.checkpoint,
          group.messages.map((item) => entryIdOf(item.message)),
        )
      : null;
  const assistantActionMarkdown =
    wholeTurnMarkdown ??
    footerActionDetails?.markdown ??
    joinMessagesMarkdown(group.messages.map((item) => item.message));

  return html`
    <div class="chat-group ${roleClass}">
      ${renderChatAvatar(
        group.role,
        {
          name: assistantName,
          avatar: opts.assistantAvatar ?? null,
        },
        {
          name: opts.userName ?? null,
          avatar: opts.userAvatar ?? null,
        },
        opts.basePath,
        opts.assistantAttachmentAuthToken,
      )}
      <div class="chat-group-messages">
        ${group.messages.map((item, index) => {
          const actionDetails = messageActionDetails[index];
          return html`
            ${renderGroupedMessage(
              item.message,
              item.key,
              buildGroupedMessageRenderOptions(group, item, index, opts),
              opts.onOpenSidebar,
            )}
            ${actionDetails && index < lastMessageIndex
              ? html`
                  <div class="chat-message-actions-row">
                    ${renderMessageActionButtons(actionDetails, opts, opts.onOpenSidebar)}
                  </div>
                `
              : nothing}
          `;
        })}
        <div class="chat-group-footer">
          <div class="chat-group-footer__meta">
            ${opts.onDelete && normalizedRole === "user"
              ? renderDeleteButton(opts.onDelete, "left")
              : nothing}
            <span class="chat-sender-name">${who}</span>
            ${renderMessageMeta(group.timestamp, meta, opts.deepThinkTier)}
          </div>
          ${showNativeAssistantActions ||
          wholeTurnMarkdown ||
          footerActionDetails ||
          checkpointHit ||
          (opts.onDelete && normalizedRole !== "user")
            ? html`
                <div class="chat-group-footer-actions">
                  ${opts.onDelete && normalizedRole !== "user"
                    ? renderDeleteButton(opts.onDelete, "right")
                    : nothing}
                  ${footerActionDetails && opts.onOpenSidebar
                    ? renderExpandButton(footerActionDetails.markdown, opts.onOpenSidebar, {
                        sessionKey: opts.sessionKey,
                        agentId: opts.agentId,
                        messageId: footerActionDetails.shouldFetchFullMessage
                          ? footerActionDetails.messageId
                          : undefined,
                      })
                    : nothing}
                  ${showNativeAssistantActions
                    ? renderNativeAssistantActions({
                        runtime: opts.messageActions!,
                        userId: assistantUserEntryId,
                        ownId: assistantOwnEntryId,
                        markdown: assistantActionMarkdown,
                        busy: Boolean(opts.isPaneBusy),
                        editable:
                          Boolean(assistantUserEntryId) && !isReadonlySessionKey(opts.sessionKey),
                        models: opts.messageActionModels ?? [],
                        sessionKey: opts.sessionKey,
                      })
                    : wholeTurnMarkdown
                      ? html`
                          ${renderCopyButton(markdownToPlainText(wholeTurnMarkdown), "复制")}
                          ${renderCopyButton(wholeTurnMarkdown, "复制为 Markdown")}
                        `
                      : footerActionDetails
                        ? renderCopyAsMarkdownButton(footerActionDetails.markdown)
                        : nothing}
                  ${checkpointHit && opts.checkpoint
                    ? renderCheckpointButton(opts.checkpoint, checkpointHit)
                    : nothing}
                </div>
              `
            : nothing}
        </div>
      </div>
    </div>
  `;
}

// ── Per-message metadata (tokens, cost, model, context %) ──

type GroupMeta = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  model: string | null;
  contextPercent: number | null;
};

function extractGroupMeta(group: MessageGroup, contextWindow: number | null): GroupMeta | null {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cost = 0;
  let model: string | null = null;
  let hasUsage = false;
  let maxPromptTokens = 0;

  for (const { message } of group.messages) {
    const m = message as Record<string, unknown>;
    if (m.role !== "assistant") {
      continue;
    }
    const usage = m.usage as Record<string, number> | undefined;
    if (usage) {
      hasUsage = true;
      const callInput = usage.input ?? usage.inputTokens ?? 0;
      const callOutput = usage.output ?? usage.outputTokens ?? 0;
      const callCacheRead = usage.cacheRead ?? usage.cache_read_input_tokens ?? 0;
      const callCacheWrite = usage.cacheWrite ?? usage.cache_creation_input_tokens ?? 0;
      input += callInput;
      output += callOutput;
      cacheRead += callCacheRead;
      cacheWrite += callCacheWrite;
      maxPromptTokens = Math.max(maxPromptTokens, callInput + callCacheRead + callCacheWrite);
    }
    const c = m.cost as Record<string, number> | undefined;
    if (c?.total) {
      cost += c.total;
    }
    if (typeof m.model === "string" && m.model !== "gateway-injected") {
      model = m.model;
    }
  }

  if (!hasUsage && !model) {
    return null;
  }

  const contextPercent =
    contextWindow && maxPromptTokens > 0
      ? Math.min(Math.round((maxPromptTokens / contextWindow) * 100), 100)
      : null;

  return { input, output, cacheRead, cacheWrite, cost, model, contextPercent };
}

function renderMessageMeta(
  timestamp: number,
  meta: GroupMeta | null,
  deepThinkTier?: string | null,
) {
  if (!meta) {
    return renderChatTimestamp(timestamp);
  }

  const parts: Array<ReturnType<typeof html>> = [];

  // Token counts: ↑input ↓output
  if (meta.input) {
    parts.push(html`<span class="msg-meta__tokens">↑${formatCompactTokenCount(meta.input)}</span>`);
  }
  if (meta.output) {
    parts.push(
      html`<span class="msg-meta__tokens">↓${formatCompactTokenCount(meta.output)}</span>`,
    );
  }

  // Cache: R/W
  if (meta.cacheRead) {
    parts.push(
      html`<span class="msg-meta__cache">R${formatCompactTokenCount(meta.cacheRead)}</span>`,
    );
  }
  if (meta.cacheWrite) {
    parts.push(
      html`<span class="msg-meta__cache">W${formatCompactTokenCount(meta.cacheWrite)}</span>`,
    );
  }

  // Cost
  if (meta.cost > 0) {
    parts.push(html`<span class="msg-meta__cost">$${meta.cost.toFixed(4)}</span>`);
  }

  // Context %
  if (meta.contextPercent !== null) {
    const pct = meta.contextPercent;
    const cls =
      pct >= 90
        ? "msg-meta__ctx msg-meta__ctx--danger"
        : pct >= 75
          ? "msg-meta__ctx msg-meta__ctx--warn"
          : "msg-meta__ctx";
    parts.push(html`<span class="${cls}">${pct}% ctx</span>`);
  }

  // K6-7c: deep-think tier badge from the session's thinkingLevel (pure projection).
  const tier = deepThinkTier ? findDeepThinkTier(deepThinkTier) : undefined;
  if (tier) {
    parts.push(
      html`<span class="msg-meta__tier" aria-label=${`深度思考：${tier.label}`}
        >${tier.label}</span
      >`,
    );
  }

  // K6-5c follow-up: the readable model name stays on the meta row beside the
  // timestamp. Keeping it in the hover popover puts an absolutely-positioned
  // capsule over the bubble's bottom edge.
  const modelLabel = meta.model ? formatChatModelLabel(meta.model) : "";

  if (parts.length === 0 && !modelLabel) {
    return renderChatTimestamp(timestamp);
  }

  const display = formatChatTimestampForDisplay(timestamp);
  const metaRow = html`
    ${renderChatTimestamp(timestamp, true)}
    ${modelLabel ? html`<span class="msg-meta__model">${modelLabel}</span>` : nothing}
  `;

  // With no token/cost/context parts there is nothing to reveal: render the
  // row directly so no empty .msg-meta__details box shows above the timestamp.
  if (parts.length === 0) {
    return html`<span class="msg-meta__summary">${metaRow}</span>`;
  }

  return html`
    <details
      class="msg-meta"
      @pointerenter=${previewMessageMeta}
      @pointerleave=${closeMessageMetaPreview}
      @focusin=${previewMessageMeta}
      @focusout=${closeMessageMetaPreview}
    >
      <summary
        class="msg-meta__summary"
        aria-label=${`Message context for ${display.title}`}
        @click=${pinMessageMetaPreview}
      >
        ${metaRow}
      </summary>
      <span class="msg-meta__details">${parts}</span>
    </details>
  `;
}

const SKIP_DELETE_CONFIRM_KEY = "openclaw:skipDeleteConfirm";
const DELETE_CONFIRM_VIEWPORT_MARGIN_PX = 8;
const DELETE_CONFIRM_TRIGGER_GAP_PX = 6;

type DeleteConfirmSide = "left" | "right";

const deleteConfirmDismissers = new WeakMap<Element, () => void>();

function shouldSkipDeleteConfirm(): boolean {
  try {
    return getSafeLocalStorage()?.getItem(SKIP_DELETE_CONFIRM_KEY) === "1";
  } catch {
    return false;
  }
}

function dismissDeleteConfirm(element: Element) {
  const dismiss = deleteConfirmDismissers.get(element);
  if (dismiss) {
    dismiss();
    return;
  }
  element.remove();
}

function resolveViewportBounds() {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? window.innerWidth ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? window.innerHeight ?? document.documentElement.clientHeight;

  return {
    bottom: top + height,
    left,
    right: left + width,
    top,
  };
}

function clampDeleteConfirmPosition(value: number, min: number, max: number) {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

function placeDeleteConfirmPopover(
  trigger: HTMLElement,
  popover: HTMLElement,
  side: DeleteConfirmSide,
) {
  const triggerRect = trigger.getBoundingClientRect();
  const popoverRect = popover.getBoundingClientRect();
  const viewport = resolveViewportBounds();
  const margin = DELETE_CONFIRM_VIEWPORT_MARGIN_PX;
  const gap = DELETE_CONFIRM_TRIGGER_GAP_PX;
  const viewportWidth = viewport.right - viewport.left;
  const viewportHeight = viewport.bottom - viewport.top;
  const popoverWidth = Math.min(popoverRect.width, viewportWidth - margin * 2);
  const popoverHeight = Math.min(popoverRect.height, viewportHeight - margin * 2);
  const spaceAbove = triggerRect.top - viewport.top - margin - gap;
  const spaceBelow = viewport.bottom - triggerRect.bottom - margin - gap;
  const placeBelow = spaceAbove < popoverHeight && spaceBelow >= spaceAbove;
  const desiredLeft = side === "left" ? triggerRect.right - popoverWidth : triggerRect.left;
  const left = clampDeleteConfirmPosition(
    desiredLeft,
    viewport.left + margin,
    viewport.right - margin - popoverWidth,
  );
  const desiredTop = placeBelow ? triggerRect.bottom + gap : triggerRect.top - gap - popoverHeight;
  const top = clampDeleteConfirmPosition(
    desiredTop,
    viewport.top + margin,
    viewport.bottom - margin - popoverHeight,
  );

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
  popover.dataset.placement = placeBelow ? "below" : "above";
}

function renderDeleteButton(onDelete: () => void, side: DeleteConfirmSide) {
  return html`
    <span class="chat-delete-wrap">
      <openclaw-tooltip content="Delete">
        <button
          class="chat-group-delete"
          aria-label="Delete message"
          @click=${(e: Event) => {
            if (shouldSkipDeleteConfirm()) {
              onDelete();
              return;
            }
            const btn = e.currentTarget as HTMLElement;
            const wrap = btn.closest(".chat-delete-wrap") as HTMLElement;
            const existing = wrap?.querySelector(".chat-delete-confirm");
            if (existing) {
              dismissDeleteConfirm(existing);
              return;
            }
            const popover = document.createElement("div");
            popover.className = `chat-delete-confirm chat-delete-confirm--${side}`;
            popover.innerHTML = `
            <p class="chat-delete-confirm__text">Delete this message?</p>
            <label class="chat-delete-confirm__remember">
              <input type="checkbox" class="chat-delete-confirm__check" />
              <span>Don't ask again</span>
            </label>
            <div class="chat-delete-confirm__actions">
              <button class="chat-delete-confirm__cancel" type="button">Cancel</button>
              <button class="chat-delete-confirm__yes" type="button">Delete</button>
            </div>
          `;
            wrap.appendChild(popover);
            placeDeleteConfirmPopover(btn, popover, side);

            const cancel = popover.querySelector(".chat-delete-confirm__cancel")!;
            const yes = popover.querySelector(".chat-delete-confirm__yes")!;
            const check = popover.querySelector(".chat-delete-confirm__check") as HTMLInputElement;

            let dismissed = false;
            function dismissPopover() {
              if (dismissed) {
                return;
              }
              dismissed = true;
              document.removeEventListener("click", closeOnOutside, true);
              deleteConfirmDismissers.delete(popover);
              popover.remove();
            }
            function closeOnOutside(evt: MouseEvent) {
              const target = evt.target;
              if (target instanceof Node && !popover.contains(target) && !btn.contains(target)) {
                dismissPopover();
              }
            }

            deleteConfirmDismissers.set(popover, dismissPopover);

            cancel.addEventListener("click", dismissPopover);
            yes.addEventListener("click", () => {
              if (check.checked) {
                try {
                  getSafeLocalStorage()?.setItem(SKIP_DELETE_CONFIRM_KEY, "1");
                } catch {}
              }
              dismissPopover();
              onDelete();
            });

            requestAnimationFrame(() => {
              if (!dismissed && popover.isConnected) {
                placeDeleteConfirmPopover(btn, popover, side);
                document.addEventListener("click", closeOnOutside, true);
              }
            });
          }}
        >
          ${icons.trash ?? icons.x}
        </button>
      </openclaw-tooltip>
    </span>
  `;
}

function resolveRenderableMessageImages(
  images: ImageBlock[],
  opts?: ImageRenderOptions,
): RenderableImageBlock[] {
  return images.flatMap((img) => {
    const isLocalImage = isLocalAssistantAttachmentSource(img.url);
    const canProxyLocalImage =
      isLocalImage && isLocalAttachmentPreviewAllowed(img.url, opts?.localMediaPreviewRoots ?? []);
    if (isLocalImage && !canProxyLocalImage) {
      return [];
    }
    const availability = canProxyLocalImage
      ? resolveAssistantAttachmentAvailability(
          img.url,
          opts?.localMediaPreviewRoots ?? [],
          opts?.basePath,
          opts?.authToken,
          opts?.onRequestUpdate,
        )
      : { status: "available" as const };
    if (availability.status !== "available") {
      return [];
    }
    const displayUrl = canProxyLocalImage
      ? buildAssistantAttachmentUrl(img.url, opts?.basePath, availability.mediaTicket)
      : img.url;
    return [{ ...img, displayUrl }];
  });
}

function handleMessageImageKeyDown(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    (event.key !== "Enter" && event.key !== " ")
  ) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat && event.currentTarget instanceof HTMLImageElement) {
    // Reuse the same capture-phase lightbox and focus return path as a pointer click.
    event.currentTarget.click();
  }
}

function renderMessageImages(images: RenderableImageBlock[], opts?: ImageRenderOptions) {
  if (images.length === 0) {
    return nothing;
  }

  const openImage = (url: string) => {
    openExternalUrlSafe(url, { allowDataImage: true });
  };

  const renderImageElement = (img: RenderableImageBlock, previewUrl: string) => html`
    <img
      src=${previewUrl}
      alt=${img.alt ?? "Attached image"}
      class="chat-message-image"
      role="button"
      tabindex="0"
      @keydown=${handleMessageImageKeyDown}
      width=${img.width ?? nothing}
      height=${img.height ?? nothing}
      @click=${() => openImage(previewUrl)}
    />
  `;

  const renderImage = (img: RenderableImageBlock) => {
    if (!isManagedOutgoingImageSource(img.displayUrl)) {
      return renderImageElement(img, img.displayUrl);
    }
    const preview = resolveManagedOutgoingImageBlobUrl(img.displayUrl, opts).then((previewUrl) => {
      if (!previewUrl) {
        return nothing;
      }
      return renderImageElement(img, previewUrl);
    });
    return until(preview, nothing);
  };

  return html` <div class="chat-message-images">${images.map((img) => renderImage(img))}</div> `;
}

function renderReplyPill(replyTarget: NormalizedMessage["replyTarget"]) {
  if (!replyTarget) {
    return nothing;
  }
  return html`
    <div class="chat-reply-pill">
      <span class="chat-reply-pill__icon">${icons.messageSquare}</span>
      <span class="chat-reply-pill__label">
        ${replyTarget.kind === "current"
          ? "Replying to current message"
          : `Replying to ${replyTarget.id}`}
      </span>
    </div>
  `;
}

function renderPairingQrExpiryNotices(notices: PairingQrExpiryNotice[]) {
  if (notices.length === 0) {
    return nothing;
  }
  return html`
    <div class="chat-pairing-qr-notices">
      ${notices.map(
        (notice) => html`
          <div
            class="chat-assistant-attachment-card chat-assistant-attachment-card--blocked chat-pairing-qr-expired"
          >
            <div class="chat-assistant-attachment-card__header">
              <span class="chat-assistant-attachment-card__icon">${icons.alertTriangle}</span>
              <span class="chat-assistant-attachment-card__title">${notice.title}</span>
              <span class="chat-assistant-attachment-badge chat-assistant-attachment-badge--muted"
                >${t("chat.pairingQrExpired.badge")}</span
              >
            </div>
            <div class="chat-assistant-attachment-card__reason">${notice.reason}</div>
          </div>
        `,
      )}
    </div>
  `;
}

function isLocalAssistantAttachmentSource(source: string): boolean {
  const trimmed = source.trim();
  if (/^\/(?:__openclaw__|media|api\/chat\/media\/outgoing)\//.test(trimmed)) {
    return false;
  }
  return (
    isCanonicalInboundMediaSource(trimmed) ||
    trimmed.startsWith("file://") ||
    trimmed.startsWith("~") ||
    trimmed.startsWith("/") ||
    /^[a-zA-Z]:[\\/]/.test(trimmed)
  );
}

function isCanonicalInboundMediaSource(source: string): boolean {
  // Match the raw one-segment form first; URL parsing would erase dot segments.
  const match = /^media:\/\/inbound\/([^/?#]+)$/i.exec(source.trim());
  if (!match?.[1]) {
    return false;
  }
  try {
    const id = decodeURIComponent(match[1]);
    return (
      id !== "." && id !== ".." && !id.includes("/") && !id.includes("\\") && !id.includes("\0")
    );
  } catch {
    return false;
  }
}

function normalizeLocalAttachmentPath(source: string): string | null {
  const trimmed = source.trim();
  if (!isLocalAssistantAttachmentSource(trimmed)) {
    return null;
  }
  if (isCanonicalInboundMediaSource(trimmed)) {
    return null;
  }
  if (trimmed.startsWith("file://")) {
    try {
      const url = new URL(trimmed);
      const pathname = decodeURIComponent(url.pathname);
      if (/^\/[a-zA-Z]:\//.test(pathname)) {
        return pathname.slice(1);
      }
      return pathname;
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith("~")) {
    return null;
  }
  return trimmed;
}

function resolveHomeCandidatesFromRoots(localMediaPreviewRoots: readonly string[]): string[] {
  const candidates = new Set<string>();
  for (const root of localMediaPreviewRoots) {
    const normalized = canonicalizeLocalPathForComparison(root.trim());
    const unixHome = normalized.match(/^(\/Users\/[^/]+|\/home\/[^/]+)(?:\/|$)/);
    if (unixHome?.[1]) {
      candidates.add(unixHome[1]);
      continue;
    }
    const windowsHome = normalized.match(/^([a-z]:\/Users\/[^/]+)(?:\/|$)/i);
    if (windowsHome?.[1]) {
      candidates.add(windowsHome[1]);
    }
  }
  return [...candidates];
}

function canonicalizeLocalPathForComparison(value: string): string {
  let slashNormalized = value.replace(/\\/g, "/").replace(/\/+$/, "");
  if (/^\/[a-zA-Z]:\//.test(slashNormalized)) {
    slashNormalized = slashNormalized.slice(1);
  }
  if (/^[a-zA-Z]:\//.test(slashNormalized)) {
    return slashNormalized.toLowerCase();
  }
  return slashNormalized;
}

// C.le.: the gateway issues tickets for ordinary user-home files, so the browser
// preflight must not hide them behind the stale preview roots. Credentials and
// non-workspace state stay excluded; `~` paths keep the roots-only check.
function isHomeMediaPathAllowed(source: string): boolean {
  const normalizedSource = normalizeLocalAttachmentPath(source);
  if (!normalizedSource) {
    return false;
  }
  const comparable = canonicalizeLocalPathForComparison(normalizedSource);
  const lower = comparable.toLowerCase();
  if (/(?:^|\/)\.ssh(?:\/|$)|\/library\/keychains(?:\/|$)/i.test(lower)) {
    return false;
  }
  const stateDir = lower.match(/\/\.openclaw(?:\/([^/]+))?/i);
  if (stateDir && !/^workspace(?:-[a-z0-9][a-z0-9._-]*)?$/.test(stateDir[1] || "")) {
    return false;
  }
  return /^(?:\/Users\/[^/]+|\/home\/[^/]+|[a-z]:\/Users\/[^/]+)\/.+$/i.test(comparable);
}

function isLocalAttachmentPreviewAllowed(
  source: string,
  localMediaPreviewRoots: readonly string[],
): boolean {
  if (isCanonicalInboundMediaSource(source) || isHomeMediaPathAllowed(source)) {
    return true;
  }
  const normalizedSource = normalizeLocalAttachmentPath(source);
  const comparableSources = normalizedSource
    ? [canonicalizeLocalPathForComparison(normalizedSource)]
    : source.trim().startsWith("~")
      ? resolveHomeCandidatesFromRoots(localMediaPreviewRoots).map((home) =>
          canonicalizeLocalPathForComparison(source.trim().replace(/^~(?=$|[\\/])/, home)),
        )
      : [];
  if (comparableSources.length === 0) {
    return false;
  }
  return localMediaPreviewRoots.some((root) => {
    const normalizedRoot = canonicalizeLocalPathForComparison(root.trim());
    return (
      normalizedRoot.length > 0 &&
      comparableSources.some(
        (comparableSource) =>
          comparableSource === normalizedRoot || comparableSource.startsWith(`${normalizedRoot}/`),
      )
    );
  });
}

function buildAssistantAttachmentUrl(
  source: string,
  basePath?: string,
  mediaTicket?: string | null,
): string {
  if (!isLocalAssistantAttachmentSource(source)) {
    return source;
  }
  const normalizedBasePath =
    basePath && basePath !== "/" ? (basePath.endsWith("/") ? basePath.slice(0, -1) : basePath) : "";
  const params = new URLSearchParams({ source });
  const normalizedMediaTicket = mediaTicket?.trim();
  if (normalizedMediaTicket) {
    params.set("mediaTicket", normalizedMediaTicket);
  }
  return `${normalizedBasePath}/__openclaw__/assistant-media?${params.toString()}`;
}

function isManagedOutgoingImageSource(source: string): boolean {
  const trimmed = source.trim();
  if (trimmed.startsWith("/api/chat/media/outgoing/")) {
    return true;
  }
  try {
    const parsed = new URL(trimmed, window.location.origin);
    return (
      parsed.origin === window.location.origin &&
      parsed.pathname.startsWith("/api/chat/media/outgoing/")
    );
  } catch {
    return false;
  }
}

function resolveManagedOutgoingImageRequesterSessionKey(source: string): string | null {
  try {
    const parsed = new URL(source, window.location.origin);
    const parts = parsed.pathname.split("/");
    const encodedSessionKey = parts[5];
    return encodedSessionKey ? decodeURIComponent(encodedSessionKey) : null;
  } catch {
    return null;
  }
}

function buildManagedOutgoingImageFetchUrl(source: string, basePath?: string): string {
  if (!source.startsWith("/")) {
    return source;
  }
  const normalizedBasePath =
    basePath && basePath !== "/" ? (basePath.endsWith("/") ? basePath.slice(0, -1) : basePath) : "";
  return `${normalizedBasePath}${source}`;
}

async function resolveManagedOutgoingImageBlobUrl(
  source: string,
  opts?: ImageRenderOptions,
): Promise<string | null> {
  const authToken = opts?.authToken?.trim() ?? "";
  const fetchUrl = buildManagedOutgoingImageFetchUrl(source, opts?.basePath);
  const cacheKey = `${fetchUrl}::${authToken}`;
  const cached = managedImageBlobUrlResolvedCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const missAt = managedImageBlobUrlMissCache.get(cacheKey);
  if (missAt && Date.now() - missAt < MANAGED_IMAGE_BLOB_URL_MISS_RETRY_MS) {
    return null;
  }
  let pending = managedImageBlobUrlCache.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const requesterSessionKey = resolveManagedOutgoingImageRequesterSessionKey(source);
      const headers = new Headers({ Accept: "image/*" });
      if (authToken) {
        headers.set("Authorization", `Bearer ${authToken}`);
      }
      if (requesterSessionKey) {
        headers.set("x-openclaw-requester-session-key", requesterSessionKey);
      }
      const res = await fetch(fetchUrl, {
        method: "GET",
        headers,
        credentials: "same-origin",
      });
      if (!res.ok) {
        managedImageBlobUrlMissCache.set(cacheKey, Date.now());
        return null;
      }
      const blob = await res.blob();
      if (!blob.type.startsWith("image/")) {
        managedImageBlobUrlMissCache.set(cacheKey, Date.now());
        return null;
      }
      const blobUrl = URL.createObjectURL(blob);
      managedImageBlobUrlResolvedCache.set(cacheKey, blobUrl);
      managedImageBlobUrlMissCache.delete(cacheKey);
      return blobUrl;
    })().finally(() => {
      managedImageBlobUrlCache.delete(cacheKey);
    });
    managedImageBlobUrlCache.set(cacheKey, pending);
  }
  return pending;
}

function buildAssistantAttachmentMetaUrl(source: string, basePath?: string): string {
  const attachmentUrl = buildAssistantAttachmentUrl(source, basePath);
  return `${attachmentUrl}${attachmentUrl.includes("?") ? "&" : "?"}meta=1`;
}

function clearAssistantAttachmentRefreshTimer(cacheKey: string) {
  const timer = assistantAttachmentRefreshTimers.get(cacheKey);
  if (timer) {
    clearTimeout(timer);
    assistantAttachmentRefreshTimers.delete(cacheKey);
  }
}

function scheduleAssistantAttachmentRefresh(
  cacheKey: string,
  availability: AssistantAttachmentAvailability,
  onRequestUpdate: (() => void) | undefined,
) {
  clearAssistantAttachmentRefreshTimer(cacheKey);
  if (
    availability.status !== "available" ||
    !availability.mediaTicket ||
    !availability.mediaTicketExpiresAt ||
    !onRequestUpdate
  ) {
    return;
  }
  const refreshInMs = Math.max(
    0,
    availability.mediaTicketExpiresAt -
      Date.now() -
      ASSISTANT_ATTACHMENT_MEDIA_TICKET_REFRESH_SKEW_MS,
  );
  const timer = setTimeout(() => {
    assistantAttachmentRefreshTimers.delete(cacheKey);
    const cached = assistantAttachmentAvailabilityCache.get(cacheKey);
    if (cached?.status !== "available" || cached.mediaTicket !== availability.mediaTicket) {
      return;
    }
    deleteAssistantAttachmentAvailability(cacheKey);
    onRequestUpdate();
  }, refreshInMs);
  assistantAttachmentRefreshTimers.set(cacheKey, timer);
}

function resolveAssistantAttachmentAvailability(
  source: string,
  localMediaPreviewRoots: readonly string[],
  basePath: string | undefined,
  authToken: string | null | undefined,
  onRequestUpdate: (() => void) | undefined,
): AssistantAttachmentAvailability {
  if (!isLocalAssistantAttachmentSource(source)) {
    return { status: "available" };
  }
  if (!isLocalAttachmentPreviewAllowed(source, localMediaPreviewRoots)) {
    return { status: "unavailable", reason: "Outside allowed folders", checkedAt: Date.now() };
  }
  const normalizedAuthToken = authToken?.trim() ?? "";
  const cacheKey = `${basePath ?? ""}::${normalizedAuthToken}::${source}`;
  const cached = assistantAttachmentAvailabilityCache.get(cacheKey);
  if (cached) {
    const now = Date.now();
    if (
      cached.status === "unavailable" &&
      now - cached.checkedAt >= ASSISTANT_ATTACHMENT_UNAVAILABLE_RETRY_MS
    ) {
      deleteAssistantAttachmentAvailability(cacheKey);
    } else if (
      cached.status === "available" &&
      cached.mediaTicket &&
      (!cached.mediaTicketExpiresAt ||
        cached.mediaTicketExpiresAt - now <= ASSISTANT_ATTACHMENT_MEDIA_TICKET_REFRESH_SKEW_MS)
    ) {
      deleteAssistantAttachmentAvailability(cacheKey);
    } else {
      scheduleAssistantAttachmentRefresh(cacheKey, cached, onRequestUpdate);
      return cached;
    }
  }
  clearAssistantAttachmentRefreshTimer(cacheKey);
  setAssistantAttachmentAvailability(cacheKey, { status: "checking" });
  if (typeof fetch === "function") {
    const headers = new Headers({ Accept: "application/json" });
    if (normalizedAuthToken) {
      headers.set("Authorization", `Bearer ${normalizedAuthToken}`);
    }
    void fetch(buildAssistantAttachmentMetaUrl(source, basePath), {
      method: "GET",
      headers,
      credentials: "same-origin",
    })
      .then(async (res) => {
        const payload = (await res.json().catch(() => null)) as {
          available?: boolean;
          mediaTicket?: string;
          mediaTicketExpiresAt?: string;
          reason?: string;
        } | null;
        if (payload?.available === true) {
          const mediaTicket = payload.mediaTicket?.trim();
          const mediaTicketExpiresAt = Date.parse(payload.mediaTicketExpiresAt ?? "");
          if (mediaTicket && !Number.isFinite(mediaTicketExpiresAt)) {
            clearAssistantAttachmentRefreshTimer(cacheKey);
            setAssistantAttachmentAvailability(cacheKey, {
              status: "unavailable",
              reason: "Attachment unavailable",
              checkedAt: Date.now(),
            });
            return;
          }
          const availability: AssistantAttachmentAvailability = {
            status: "available",
            ...(mediaTicket ? { mediaTicket, mediaTicketExpiresAt } : {}),
          };
          setAssistantAttachmentAvailability(cacheKey, availability);
          scheduleAssistantAttachmentRefresh(cacheKey, availability, onRequestUpdate);
        } else {
          clearAssistantAttachmentRefreshTimer(cacheKey);
          setAssistantAttachmentAvailability(cacheKey, {
            status: "unavailable",
            reason: payload?.reason?.trim() || "Attachment unavailable",
            checkedAt: Date.now(),
          });
        }
      })
      .catch(() => {
        clearAssistantAttachmentRefreshTimer(cacheKey);
        setAssistantAttachmentAvailability(cacheKey, {
          status: "unavailable",
          reason: "Attachment unavailable",
          checkedAt: Date.now(),
        });
      })
      .finally(() => {
        onRequestUpdate?.();
      });
  }
  return { status: "checking" };
}

function renderAssistantAttachmentStatusCard(params: {
  kind: "image" | "audio" | "video" | "document";
  label: string;
  badge: string;
  reason?: string;
  path?: string;
}) {
  const icon =
    params.kind === "image"
      ? icons.image
      : params.kind === "audio"
        ? icons.mic
        : params.kind === "video"
          ? icons.monitor
          : icons.paperclip;
  return html`
    <div
      class="chat-assistant-attachment-card chat-assistant-attachment-card--blocked"
      data-pk-attachment-path=${params.path ?? nothing}
    >
      <div class="chat-assistant-attachment-card__header">
        <span class="chat-assistant-attachment-card__icon">${icon}</span>
        <span class="chat-assistant-attachment-card__title">${params.label}</span>
        <span class="chat-assistant-attachment-badge chat-assistant-attachment-badge--muted"
          >${params.badge}</span
        >
      </div>
      ${params.reason
        ? html`<div class="chat-assistant-attachment-card__reason">${params.reason}</div>`
        : nothing}
    </div>
  `;
}

function renderAssistantAttachments(
  attachments: AttachmentItem[],
  localMediaPreviewRoots: readonly string[],
  basePath?: string,
  authToken?: string | null,
  onRequestUpdate?: () => void,
  onAssistantAttachmentLoaded?: () => void,
) {
  if (attachments.length === 0) {
    return nothing;
  }
  const rendered: Array<ReturnType<typeof html>> = [];
  for (const { attachment } of laolaoDeliveryAttachments(attachments)) {
    // Super Pinkie patch apply-control-ui-file-delivery: a local deliverable is handed to
    // Pinkie's native card before any availability check; it never fetches a media ticket.
    const deliveryPath = laolaoDeliveryPath(attachment.url);
    if (deliveryPath) {
      rendered.push(html`<div
        class="chat-assistant-attachment-card laolao-delivery-card"
        data-laolao-material-path=${deliveryPath}
        data-laolao-material-kind=${attachment.kind}
        data-laolao-material-name=${attachment.label}
        @laolao-delivery-ready=${() => onAssistantAttachmentLoaded?.()}
      ></div>`);
      continue;
    }
    const availability = resolveAssistantAttachmentAvailability(
      attachment.url,
      localMediaPreviewRoots,
      basePath,
      authToken,
      onRequestUpdate,
    );
    const attachmentUrl =
      availability.status === "available"
        ? buildAssistantAttachmentUrl(attachment.url, basePath, availability.mediaTicket)
        : null;
    // Skip dead "Unavailable / Outside allowed folders" cards when a local file
    // cannot be previewed directly; valid files already open via inline links / delivery cards.
    if (!attachmentUrl && availability.status === "unavailable") {
      continue;
    }
    if (attachment.kind === "image") {
      if (!attachmentUrl) {
        rendered.push(
          renderAssistantAttachmentStatusCard({
            path: attachment.url,
            kind: "image",
            label: attachment.label,
            badge: "Checking...",
          }),
        );
        continue;
      }
      rendered.push(html`
        <img
          data-pk-attachment-path=${attachment.url}
          src=${attachmentUrl}
          alt=${attachment.label}
          class="chat-message-image"
          role="button"
          tabindex="0"
          @keydown=${handleMessageImageKeyDown}
          @click=${() => openExternalUrlSafe(attachmentUrl, { allowDataImage: true })}
        />
      `);
      continue;
    }
    if (attachment.kind === "audio") {
      rendered.push(html`
        <div
          class="chat-assistant-attachment-card chat-assistant-attachment-card--audio"
          data-pk-attachment-path=${attachment.url}
        >
          <div class="chat-assistant-attachment-card__header">
            <span class="chat-assistant-attachment-card__title">${attachment.label}</span>
            ${!attachmentUrl
              ? html`<span
                  class="chat-assistant-attachment-badge chat-assistant-attachment-badge--muted"
                  >Checking...</span
                >`
              : attachment.isVoiceNote
                ? html`<span class="chat-assistant-attachment-badge">Voice note</span>`
                : nothing}
          </div>
          ${attachmentUrl
            ? html`<audio
                controls
                preload="metadata"
                src=${attachmentUrl}
                @loadedmetadata=${() => onAssistantAttachmentLoaded?.()}
              ></audio>`
            : nothing}
        </div>
      `);
      continue;
    }
    if (attachment.kind === "video") {
      if (!attachmentUrl) {
        rendered.push(
          renderAssistantAttachmentStatusCard({
            path: attachment.url,
            kind: "video",
            label: attachment.label,
            badge: "Checking...",
          }),
        );
        continue;
      }
      rendered.push(html`
        <div
          class="chat-assistant-attachment-card chat-assistant-attachment-card--video"
          data-pk-attachment-path=${attachment.url}
        >
          <video
            controls
            preload="metadata"
            src=${attachmentUrl}
            @loadedmetadata=${() => onAssistantAttachmentLoaded?.()}
          ></video>
          <a
            class="chat-assistant-attachment-card__link"
            href=${attachmentUrl}
            target="_blank"
            rel="noreferrer"
            >${attachment.label}</a
          >
          <button type="button" class="laolao-video-workspace-open">在侧栏打开</button>
        </div>
      `);
      continue;
    }
    if (!attachmentUrl) {
      rendered.push(
        renderAssistantAttachmentStatusCard({
          path: attachment.url,
          kind: "document",
          label: attachment.label,
          badge: "Checking...",
        }),
      );
      continue;
    }
    rendered.push(html`
      <div
        class="chat-assistant-attachment-card pinkie-link-file"
        data-pk-attachment-path=${attachment.url}
      >
        <span class="chat-assistant-attachment-card__icon">${icons.paperclip}</span>
        <a
          class="chat-assistant-attachment-card__link"
          href=${attachmentUrl}
          target="_blank"
          rel="noreferrer"
          >${attachment.label}</a
        >
      </div>
    `);
  }
  if (rendered.length === 0) {
    return nothing;
  }
  return html`<div class="chat-assistant-attachments">${rendered}</div>`;
}

function renderInlineToolCards(
  toolCards: ToolCard[],
  opts: {
    messageKey: string;
    sessionKey?: string;
    agentId?: string;
    onOpenSidebar?: (content: SidebarContent) => void;
    isToolExpanded?: (toolCardId: string) => boolean;
    onToggleToolExpanded?: (toolCardId: string) => void;
    turnSucceeded?: boolean;
    toolRowLive?: boolean;
    canvasPluginSurfaceUrl?: string | null;
    embedSandboxMode?: EmbedSandboxMode;
    allowExternalEmbedUrls?: boolean;
  },
) {
  return html`
    <div class="chat-tools-inline">
      ${toolCards.map((card, index) =>
        renderToolCard(card, {
          expanded: opts.isToolExpanded?.(`${opts.messageKey}:toolcard:${index}`) ?? false,
          turnSucceeded: opts.turnSucceeded,
          toolRowLive: opts.toolRowLive === true && index === toolCards.length - 1,
          onToggleExpanded: opts.onToggleToolExpanded
            ? () => opts.onToggleToolExpanded?.(`${opts.messageKey}:toolcard:${index}`)
            : () => undefined,
          sessionKey: opts.sessionKey,
          agentId: opts.agentId,
          onOpenSidebar: opts.onOpenSidebar,
          canvasPluginSurfaceUrl: opts.canvasPluginSurfaceUrl,
          embedSandboxMode: opts.embedSandboxMode ?? "scripts",
          allowExternalEmbedUrls: opts.allowExternalEmbedUrls ?? false,
        }),
      )}
    </div>
  `;
}

/**
 * Max characters for auto-detecting and pretty-printing JSON.
 * Prevents DoS from large JSON payloads in assistant/tool messages.
 */
const MAX_JSON_AUTOPARSE_CHARS = 20_000;

/**
 * Detect whether a trimmed string is a JSON object or array.
 * Must start with `{`/`[` and end with `}`/`]` and parse successfully.
 * Size-capped to prevent render-loop DoS from large JSON messages.
 */
function detectJson(text: string): { parsed: unknown; pretty: string } | null {
  const trimmed = text.trim();

  // Enforce size cap to prevent UI freeze from multi-MB JSON payloads
  if (trimmed.length > MAX_JSON_AUTOPARSE_CHARS) {
    return null;
  }

  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      return { parsed, pretty: JSON.stringify(parsed, null, 2) };
    } catch {
      return null;
    }
  }
  return null;
}

/** Build a short summary label for collapsed JSON (type + key count or array length). */
function jsonSummaryLabel(parsed: unknown): string {
  if (Array.isArray(parsed)) {
    return `Array (${parsed.length} item${parsed.length === 1 ? "" : "s"})`;
  }
  if (parsed && typeof parsed === "object") {
    const keys = Object.keys(parsed as Record<string, unknown>);
    if (keys.length <= 4) {
      return `{ ${keys.join(", ")} }`;
    }
    return `Object (${keys.length} keys)`;
  }
  return "JSON";
}

function renderExpandButton(
  markdown: string,
  onOpenSidebar: (content: SidebarContent) => void,
  options?: {
    sessionKey?: string;
    agentId?: string;
    messageId?: string;
  },
) {
  return html`
    <openclaw-tooltip content="Open in canvas">
      <button
        class="btn btn--xs chat-expand-btn"
        type="button"
        aria-label="Open in canvas"
        @click=${() =>
          onOpenSidebar({
            kind: "markdown",
            content: markdown,
            ...(options?.sessionKey && options?.messageId
              ? {
                  fullMessageRequest: {
                    sessionKey: options.sessionKey,
                    ...(options.agentId ? { agentId: options.agentId } : {}),
                    messageId: options.messageId,
                    kind: "assistant_message" as const,
                  },
                }
              : {}),
          })}
      >
        <span class="chat-expand-btn__icon" aria-hidden="true">${icons.panelRightOpen}</span>
      </button>
    </openclaw-tooltip>
  `;
}

type MessageActionDetails = {
  markdown: string;
  messageId?: string;
  shouldFetchFullMessage: boolean;
};

function resolveNormalizedMessageMarkdown(normalizedMessage: NormalizedMessage): string {
  return normalizedMessage.content
    .reduce<string[]>((lines, item) => {
      if (item.type === "text" && typeof item.text === "string") {
        lines.push(item.text);
      }
      return lines;
    }, [])
    .join("\n")
    .trim();
}

function resolveMessageActionDetails(
  message: unknown,
  onOpenSidebar?: (content: SidebarContent) => void,
): MessageActionDetails | null {
  const record = message as Record<string, unknown>;
  const normalizedMessage = normalizeMessage(message);
  if (normalizeRoleForGrouping(normalizedMessage.role) !== "assistant") {
    return null;
  }
  const markdown = stripThinkingTags(resolveNormalizedMessageMarkdown(normalizedMessage)).trim();
  if (!markdown) {
    return null;
  }
  const transcriptMeta =
    record["__openclaw"] &&
    typeof record["__openclaw"] === "object" &&
    !Array.isArray(record["__openclaw"])
      ? (record["__openclaw"] as Record<string, unknown>)
      : null;
  const messageId =
    typeof transcriptMeta?.id === "string"
      ? transcriptMeta.id
      : typeof record.messageId === "string"
        ? record.messageId
        : undefined;
  return {
    markdown,
    messageId,
    shouldFetchFullMessage: Boolean(
      onOpenSidebar &&
      messageId &&
      !record.openclawMessageToolMirror &&
      (transcriptMeta?.truncated === true || markdown.includes("\n...(truncated)...")),
    ),
  };
}

function renderMessageActionButtons(
  details: MessageActionDetails,
  opts: {
    sessionKey?: string;
    agentId?: string;
  },
  onOpenSidebar?: (content: SidebarContent) => void,
) {
  return html`
    ${onOpenSidebar
      ? renderExpandButton(details.markdown, onOpenSidebar, {
          sessionKey: opts.sessionKey,
          agentId: opts.agentId,
          messageId: details.shouldFetchFullMessage ? details.messageId : undefined,
        })
      : nothing}
    ${renderCopyAsMarkdownButton(details.markdown)}
  `;
}

const editingMessageKeysBySession = new Map<string, Set<string>>();

function showMessageActionError(error: unknown) {
  let toast = document.querySelector<HTMLElement>(".pinkie-msg-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.className = "pinkie-msg-toast";
    toast.setAttribute("role", "status");
    document.body.append(toast);
  }
  toast.textContent = error instanceof Error ? error.message : "没改成，请稍后再试";
  toast.dataset.show = "1";
  const node = toast;
  setTimeout(() => {
    delete node.dataset.show;
  }, 2600);
}

function renderMessageVariants(
  runtime: MessageActionsRuntime | undefined,
  entryId: string,
  busy: boolean,
) {
  const variant = runtime?.variant(entryId);
  if (!runtime || !variant || variant.total <= 1) {
    return nothing;
  }
  const go = (offset: number) => {
    const target = variant.siblings[variant.index - 1 + offset];
    if (target) {
      void runtime.act("pinkie.chat.switch", { entryId: target }).catch(showMessageActionError);
    }
  };
  return html`<span class="pinkie-msg-variants">
    <button
      type="button"
      class="pinkie-msg-btn pinkie-msg-variants__step"
      aria-label="上一版"
      title="上一版"
      ?disabled=${busy || variant.index <= 1}
      @click=${() => go(-1)}
    >
      ‹
    </button>
    <span class="pinkie-msg-variants__count">${variant.index} / ${variant.total}</span>
    <button
      type="button"
      class="pinkie-msg-btn pinkie-msg-variants__step"
      aria-label="下一版"
      title="下一版"
      ?disabled=${busy || variant.index >= variant.total}
      @click=${() => go(1)}
    >
      ›
    </button>
  </span>`;
}

export function editingMessageSignature(sessionKey: string): string {
  return JSON.stringify([...(editingMessageKeysBySession.get(sessionKey) ?? [])].toSorted());
}

function getEditingMessageKeys(sessionKey: string): Set<string> {
  let keys = editingMessageKeysBySession.get(sessionKey);
  if (!keys) {
    keys = new Set<string>();
    editingMessageKeysBySession.set(sessionKey, keys);
  }
  return keys;
}

/** Test-only reset so edit-box state doesn't leak between unit tests. */
export function resetEditingMessageStateForTest() {
  editingMessageKeysBySession.clear();
}

function findEditBoxTextarea(target: EventTarget | null): HTMLTextAreaElement | null {
  if (!(target instanceof HTMLElement)) {
    return null;
  }
  return (
    target.closest(".chat-edit-box")?.querySelector<HTMLTextAreaElement>(".chat-edit-box__input") ??
    null
  );
}

function renderEditButton(
  messageKey: string,
  sessionKey: string,
  disabled: boolean,
  onRequestUpdate?: () => void,
) {
  return html`
    <openclaw-tooltip content=${disabled ? "这轮跑完再改" : "编辑"}>
      <button
        class="btn btn--xs chat-edit-btn"
        type="button"
        aria-label="编辑"
        title=${disabled ? "这轮跑完再改" : nothing}
        ?disabled=${disabled}
        @click=${() => {
          getEditingMessageKeys(sessionKey).add(messageKey);
          onRequestUpdate?.();
        }}
      >
        <span class="chat-edit-btn__icon" aria-hidden="true">${icons.edit}</span>
      </button>
    </openclaw-tooltip>
  `;
}

// Inline edit box (mirrors the Pinkie injection's startEdit contract): the
// prior version stays in the transcript and can be switched back to; this
// only opens/closes the box and hands the typed text to onEditMessage.
function renderEditBox(
  messageKey: string,
  sessionKey: string,
  entryId: string,
  text: string,
  busy: boolean,
  onEditMessage?: (detail: {
    messageKey: string;
    entryId: string;
    text: string;
  }) => void | boolean | Promise<boolean>,
  onRequestUpdate?: () => void,
) {
  const close = () => {
    getEditingMessageKeys(sessionKey).delete(messageKey);
    onRequestUpdate?.();
  };
  const submit = (area: HTMLTextAreaElement | null) => {
    const send = area
      ?.closest(".chat-edit-box")
      ?.querySelector<HTMLButtonElement>(".chat-edit-box__send");
    if (busy || send?.disabled) {
      return;
    }
    const value = area?.value ?? "";
    if (!value.trim()) {
      return;
    }
    const result = onEditMessage?.({ messageKey, entryId, text: value });
    if (result instanceof Promise) {
      if (send) {
        send.disabled = true;
      }
      void result.then(
        (ok) => {
          if (ok) {
            close();
          } else if (send) {
            send.disabled = false;
          }
        },
        () => {
          if (send) {
            send.disabled = false;
          }
        },
      );
    } else if (result !== false) {
      close();
    }
  };
  return html`
    <div class="chat-edit-box">
      <textarea
        class="chat-edit-box__input"
        aria-label="修改这条消息"
        .value=${text}
        ?disabled=${busy}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit(event.currentTarget as HTMLTextAreaElement);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      ></textarea>
      <div class="chat-edit-box__row">
        <span class="chat-edit-box__hint">旧的那一版会保留，可以切回去</span>
        <button class="btn btn--xs chat-edit-box__cancel" type="button" @click=${close}>
          取消
        </button>
        <button
          class="btn btn--xs primary chat-edit-box__send"
          type="button"
          ?disabled=${busy}
          @click=${(event: MouseEvent) => submit(findEditBoxTextarea(event.currentTarget))}
        >
          发送
        </button>
      </div>
    </div>
  `;
}

export function renderGroupedMessage(
  message: unknown,
  messageKey: string,
  opts: {
    messageActions?: MessageActionsRuntime;
    isStreaming: boolean;
    sessionKey?: string;
    agentId?: string;
    duplicateCount?: number;
    showReasoning: boolean;
    showToolCalls?: boolean;
    turnSucceeded?: boolean;
    /** K6-4c: render the "live row" marker on the last tool row of a running group. */
    toolRowLive?: boolean;
    autoExpandToolCalls?: boolean;
    isToolMessageExpanded?: (messageId: string) => boolean | undefined;
    onToggleToolMessageExpanded?: (messageId: string, expanded?: boolean) => void;
    isToolExpanded?: (toolCardId: string) => boolean;
    onToggleToolExpanded?: (toolCardId: string) => void;
    onRequestUpdate?: () => void;
    canvasPluginSurfaceUrl?: string | null;
    basePath?: string;
    localMediaPreviewRoots?: readonly string[];
    assistantAttachmentAuthToken?: string | null;
    onAssistantAttachmentLoaded?: () => void;
    embedSandboxMode?: EmbedSandboxMode;
    allowExternalEmbedUrls?: boolean;
    /** K6-7c: deep-think tier id from the session's thinkingLevel, for the meta badge. */
    deepThinkTier?: string | null;
    /** True while the chat pane has a run in flight; disables edit affordances. */
    isPaneBusy?: boolean;
    onEditMessage?: (detail: {
      messageKey: string;
      entryId: string;
      text: string;
    }) => void | boolean | Promise<boolean>;
  },
  onOpenSidebar?: (content: SidebarContent) => void,
) {
  const m = message as Record<string, unknown>;
  const role = typeof m.role === "string" ? m.role : "unknown";
  const sourceRole = normalizeRoleForGrouping(role);
  const normalizedMessage = normalizeMessage(message);
  const normalizedRole = normalizeRoleForGrouping(normalizedMessage.role);
  const isToolShell = normalizedRole === "tool";
  const isStandaloneToolMessage = isStandaloneToolMessageForDisplay(message);

  const toolCards = (opts.showToolCalls ?? true) ? extractToolCardsCached(message, messageKey) : [];
  const hasToolCards = toolCards.length > 0;
  const imageRenderOptions = {
    localMediaPreviewRoots: opts.localMediaPreviewRoots ?? [],
    basePath: opts.basePath,
    authToken: opts.assistantAttachmentAuthToken,
    onRequestUpdate: opts.onRequestUpdate,
  };
  schedulePairingQrExpiryRefresh(messageKey, message, opts.onRequestUpdate);
  // Super Pinkie patch apply-control-ui-file-delivery: a transcript MediaPath image that is a local
  // deliverable renders as its card (extractTranscriptAttachments), not a second time as an image.
  const transcriptMedia = extractTranscriptMediaEntries(message);
  const images = resolveRenderableMessageImages(
    extractImages(message).filter(
      (image) =>
        !(
          laolaoDeliveryPath(image.url) && transcriptMedia.some((entry) => entry.path === image.url)
        ),
    ),
    imageRenderOptions,
  );
  const hasImages = images.length > 0;
  const pairingQrExpiryNotices = extractPairingQrExpiryNotices(message);
  const hasPairingQrExpiryNotices = pairingQrExpiryNotices.length > 0;

  const extractedText = resolveNormalizedMessageMarkdown(normalizedMessage);
  const mentions = sourceRole === "user" ? sentMentions(message) : [];
  const userEntryId = sourceRole === "user" ? entryIdOf(message) : "";
  const canEditUserMessage =
    sourceRole === "user" && Boolean(userEntryId) && !isReadonlySessionKey(opts.sessionKey);
  const assistantAttachments = normalizedMessage.content.filter(
    (item): item is AttachmentItem => item.type === "attachment",
  );
  const visibleAttachments = [...assistantAttachments, ...extractTranscriptAttachments(message)];
  const assistantViewBlocks = normalizedMessage.content.filter(
    (item): item is Extract<MessageContentItem, { type: "canvas" }> => item.type === "canvas",
  );
  const extractedThinking =
    opts.showReasoning && role === "assistant" ? extractThinkingCached(message) : null;
  const markdownBase = extractedText?.trim() ? extractedText : null;
  const reasoningMarkdown = extractedThinking ? formatReasoningMarkdown(extractedThinking) : null;
  const markdown = markdownBase;
  const markdownRenderOptions: MarkdownRenderOptions = {
    codeBlockChrome: role === "user" ? "none" : "copy",
    fileLinks: true,
    shortFileLinks: role !== "user",
    ...(mentions.length ? { mentions } : {}),
  };

  // Detect pure-JSON messages and render as collapsible block
  const jsonResult = markdown && !opts.isStreaming ? detectJson(markdown) : null;
  const parsedAskAnswer =
    sourceRole === "user" && markdown && !opts.isStreaming ? parseAskAnswer(markdown) : null;
  const parsedQuotedReply =
    !parsedAskAnswer && sourceRole === "user" && markdown && !opts.isStreaming
      ? parseUserQuotedReply(markdown)
      : null;
  const userCopyText = parsedAskAnswer
    ? askAnswerPlainCopyText(parsedAskAnswer)
    : parsedQuotedReply
      ? parsedQuotedReply.body
      : extractedText;

  const bubbleClasses = [
    "chat-bubble",
    isToolShell ? "chat-bubble--tool-shell" : "",
    opts.isStreaming ? "streaming" : "",
    "fade-in",
  ]
    .filter(Boolean)
    .join(" ");

  // Suppress empty bubbles when tool cards are the only content and toggle is off
  const visibleToolCards = hasToolCards && (opts.showToolCalls ?? true);
  if (
    !markdown &&
    !visibleToolCards &&
    !hasImages &&
    !hasPairingQrExpiryNotices &&
    visibleAttachments.length === 0 &&
    assistantViewBlocks.length === 0 &&
    !normalizedMessage.replyTarget
  ) {
    return nothing;
  }

  const toolMessageDisclosureId = `toolmsg:${messageKey}`;
  const toolMessageExpanded = opts.isToolMessageExpanded?.(toolMessageDisclosureId) ?? false;
  const toolNames = [...new Set(toolCards.map((c) => c.name))];
  // K6-4c: this rendered row represents one tool result, so classify it by its
  // own tool name (falling back to the shared cards when the message has none).
  const rowToolName =
    typeof (message as Record<string, unknown> | null)?.["toolName"] === "string"
      ? String((message as Record<string, unknown>)["toolName"])
      : (toolCards[0]?.name ?? "");
  const singleToolCard = toolCards.length === 1 ? toolCards[0] : null;
  const toolMessageHasError = toolCards.some(isToolCardError) && opts.turnSucceeded !== true;
  const singleToolDisplay = singleToolCard
    ? resolveToolDisplay({
        name: singleToolCard.name,
        args: singleToolCard.args,
        detailMode: "explain",
      })
    : null;
  const singleToolDisplayDetail =
    !toolMessageHasError && singleToolCard && singleToolDisplay
      ? resolveCollapsedToolDetail(singleToolCard, singleToolDisplay.detail)
      : undefined;
  const toolSummaryLabelRaw = toolMessageHasError
    ? singleToolDisplay
      ? singleToolDisplay.label
      : toolNames.length <= 3
        ? toolNames.join(", ")
        : `${toolNames.slice(0, 2).join(", ")} +${toolNames.length - 2} more`
    : singleToolDisplayDetail
      ? !markdown && !hasImages
        ? singleToolDisplayDetail
        : singleToolCard?.outputText?.trim()
          ? "output"
          : undefined
      : toolNames.length <= 3
        ? toolNames.join(", ")
        : `${toolNames.slice(0, 2).join(", ")} +${toolNames.length - 2} more`;
  const toolPreview = markdown ? (formatCollapsedToolPreviewText(markdown) ?? "") : "";
  const toolMessageLabelRaw = toolMessageHasError
    ? "Tool error"
    : singleToolDisplay && !markdown && !hasImages
      ? singleToolDisplay.label
      : "Tool output";
  const toolMessageLabel =
    formatCollapsedToolSummaryText(toolMessageLabelRaw) ?? toolMessageLabelRaw;
  const toolSummaryLabel = formatDistinctCollapsedToolSummaryText(
    toolSummaryLabelRaw,
    toolMessageLabel,
  );
  const toolMessageIcon = singleToolDisplay ? renderChatIcon(singleToolDisplay.icon) : icons.zap;
  const standaloneToolRowKind = resolveToolRowKind(
    null,
    [rowToolName, toolMessageLabel, toolSummaryLabel].filter(Boolean).join(" "),
    singleToolCard ?? undefined,
  );
  const assistantViewContent =
    sourceRole === "assistant" && assistantViewBlocks.length > 0
      ? html`${assistantViewBlocks.map(
          (block) => html`${renderToolPreview(block.preview, "chat_message", {
            onOpenSidebar,
            rawText: block.rawText ?? null,
            canvasPluginSurfaceUrl: opts.canvasPluginSurfaceUrl,
            embedSandboxMode: opts.embedSandboxMode ?? "scripts",
          })}
          ${block.rawText ? renderRawOutputToggle(block.rawText) : nothing}`,
        )}`
      : nothing;

  const duplicateCount = Math.max(1, Math.floor(opts.duplicateCount ?? 1));

  return html`
    <div
      class="${bubbleClasses}"
      data-message-id=${messageKey}
      data-message-text=${extractedText || nothing}
      data-pinkie-streaming=${opts.isStreaming ? "true" : nothing}
      @click=${mentions.length ? openMentionRef : nothing}
    >
      ${renderReplyPill(normalizedMessage.replyTarget)}
      ${isStandaloneToolMessage
        ? html`
            <div
              class="chat-tool-msg-collapse chat-tool-msg-collapse--manual ${toolMessageExpanded
                ? "is-open"
                : ""}"
            >
              <button
                class="chat-tool-msg-summary ${toolMessageHasError
                  ? "chat-tool-msg-summary--error"
                  : ""}"
                type="button"
                aria-expanded=${String(toolMessageExpanded)}
                data-tool-kind=${standaloneToolRowKind.kind}
                data-tool-live=${opts.toolRowLive ? "1" : nothing}
                @click=${(event: MouseEvent) => {
                  if (shouldToggleSelectableDisclosure(event)) {
                    opts.onToggleToolMessageExpanded?.(toolMessageDisclosureId);
                  }
                }}
              >
                ${renderToolStreamRowDecor(standaloneToolRowKind.kind, opts.toolRowLive)}
                <span class="chat-tool-msg-summary__icon">${toolMessageIcon}</span>
                <span class="chat-tool-msg-summary__label">${toolMessageLabel}</span>
                ${toolSummaryLabel
                  ? html`<span class="chat-tool-msg-summary__names"
                      >${localizedToolDetail(toolSummaryLabel)}</span
                    >`
                  : toolPreview
                    ? html`<span class="chat-tool-msg-summary__preview">${toolPreview}</span>`
                    : nothing}
                ${renderToolDiffStat(
                  singleToolCard && !toolMessageHasError ? toolCardDiff(singleToolCard) : null,
                )}
              </button>
              ${toolMessageExpanded
                ? html`
                    <div class="chat-tool-msg-body">
                      ${renderPairingQrExpiryNotices(pairingQrExpiryNotices)}
                      ${renderMessageImages(images, imageRenderOptions)}
                      ${renderAssistantAttachments(
                        visibleAttachments,
                        opts.localMediaPreviewRoots ?? [],
                        opts.basePath,
                        opts.assistantAttachmentAuthToken,
                        opts.onRequestUpdate,
                        opts.onAssistantAttachmentLoaded,
                      )}
                      ${assistantViewContent}
                      ${reasoningMarkdown
                        ? html`<div class="chat-thinking">
                            ${unsafeHTML(toSanitizedMarkdownHtml(reasoningMarkdown))}
                          </div>`
                        : nothing}
                      ${jsonResult
                        ? html`<details
                            class="chat-json-collapse"
                            ?open=${Boolean(opts.autoExpandToolCalls)}
                          >
                            <summary class="chat-json-summary">
                              <span class="chat-json-badge">JSON</span>
                              <span class="chat-json-label"
                                >${jsonSummaryLabel(jsonResult.parsed)}</span
                              >
                            </summary>
                            <pre class="chat-json-content"><code>${jsonResult.pretty}</code></pre>
                          </details>`
                        : markdown
                          ? renderMarkdownText(markdown, opts.isStreaming, markdownRenderOptions)
                          : nothing}
                      ${hasToolCards
                        ? singleToolCard && !markdown && !hasImages
                          ? renderExpandedToolCardContent(
                              singleToolCard,
                              opts.sessionKey,
                              onOpenSidebar,
                              opts.canvasPluginSurfaceUrl,
                              opts.embedSandboxMode ?? "scripts",
                              opts.allowExternalEmbedUrls ?? false,
                            )
                          : renderInlineToolCards(toolCards, {
                              toolRowLive: opts.toolRowLive,
                              messageKey,
                              sessionKey: opts.sessionKey,
                              agentId: opts.agentId,
                              onOpenSidebar,
                              isToolExpanded: opts.isToolExpanded,
                              onToggleToolExpanded: opts.onToggleToolExpanded,
                              turnSucceeded: opts.turnSucceeded,
                              canvasPluginSurfaceUrl: opts.canvasPluginSurfaceUrl,
                              embedSandboxMode: opts.embedSandboxMode ?? "scripts",
                              allowExternalEmbedUrls: opts.allowExternalEmbedUrls ?? false,
                            })
                        : nothing}
                    </div>
                  `
                : nothing}
            </div>
          `
        : html`
            ${renderPairingQrExpiryNotices(pairingQrExpiryNotices)}
            ${renderMessageImages(images, imageRenderOptions)}
            ${reasoningMarkdown
              ? html`<div class="chat-thinking">
                  ${unsafeHTML(toSanitizedMarkdownHtml(reasoningMarkdown))}
                </div>`
              : nothing}
            ${assistantViewContent}
            ${jsonResult
              ? html`<details class="chat-json-collapse">
                  <summary class="chat-json-summary">
                    <span class="chat-json-badge">JSON</span>
                    <span class="chat-json-label">${jsonSummaryLabel(jsonResult.parsed)}</span>
                  </summary>
                  <pre class="chat-json-content"><code>${jsonResult.pretty}</code></pre>
                </details>`
              : parsedAskAnswer
                ? renderAskAnswerBubble(parsedAskAnswer)
                : parsedQuotedReply
                  ? renderUserQuotedReplyBubble(
                      parsedQuotedReply,
                      opts.isStreaming,
                      markdownRenderOptions,
                    )
                  : markdown
                    ? renderMarkdownText(markdown, opts.isStreaming, markdownRenderOptions)
                    : nothing}
            ${hasToolCards
              ? renderInlineToolCards(toolCards, {
                  toolRowLive: opts.toolRowLive,
                  messageKey,
                  sessionKey: opts.sessionKey,
                  agentId: opts.agentId,
                  onOpenSidebar,
                  isToolExpanded: opts.isToolExpanded,
                  onToggleToolExpanded: opts.onToggleToolExpanded,
                  turnSucceeded: opts.turnSucceeded,
                  canvasPluginSurfaceUrl: opts.canvasPluginSurfaceUrl,
                  embedSandboxMode: opts.embedSandboxMode ?? "scripts",
                  allowExternalEmbedUrls: opts.allowExternalEmbedUrls ?? false,
                })
              : nothing}
            ${renderAssistantAttachments(
              visibleAttachments,
              opts.localMediaPreviewRoots ?? [],
              opts.basePath,
              opts.assistantAttachmentAuthToken,
              opts.onRequestUpdate,
              opts.onAssistantAttachmentLoaded,
            )}
          `}
      ${sourceRole === "user" && extractedText
        ? html`<div
            class="chat-message-actions-row chat-message-actions-row--user pinkie-msg-row pinkie-msg-row--user"
          >
            ${renderMessageVariants(opts.messageActions, userEntryId, Boolean(opts.isPaneBusy))}
            ${renderCopyButton(userCopyText, "复制")}
            ${canEditUserMessage
              ? renderEditButton(
                  messageKey,
                  opts.sessionKey ?? messageKey,
                  Boolean(opts.isPaneBusy),
                  opts.onRequestUpdate,
                )
              : nothing}
          </div>`
        : nothing}
      ${canEditUserMessage && getEditingMessageKeys(opts.sessionKey ?? messageKey).has(messageKey)
        ? renderEditBox(
            messageKey,
            opts.sessionKey ?? messageKey,
            userEntryId,
            extractedText,
            Boolean(opts.isPaneBusy),
            opts.onEditMessage,
            opts.onRequestUpdate,
          )
        : nothing}
      ${duplicateCount > 1
        ? html`<div
            class="chat-duplicate-count"
            aria-label=${`${duplicateCount} consecutive identical messages collapsed`}
          >
            ×${duplicateCount}
          </div>`
        : nothing}
      ${opts.isStreaming
        ? // K6 stream-fx: the breathing cursor laolao-stream-fx.js appended with a
          // MutationObserver, rendered by the host as the bubble's last child.
          html`<span class=${STREAM_CURSOR_CLASS} data-cle-cursor aria-hidden="true"></span>`
        : nothing}
    </div>
  `;
}

/** The conversations a sent message @-mentioned, read from the text the model got. */
function sentMentions(message: unknown): MarkdownMention[] {
  return splitMentionRefs(extractRawText(message) ?? "").refs.flatMap((ref) =>
    ref.kind === "session" ? [{ label: ref.label, title: ref.title, sessionKey: ref.key }] : [],
  );
}

function openMentionRef(event: Event) {
  const chip = (event.target as Element | null)?.closest<HTMLElement>(".pinkie-mention-ref");
  const sessionKey = chip?.dataset.sessionKey;
  if (sessionKey) {
    window.dispatchEvent(
      new CustomEvent("pinkie:open-session-in-mode", { detail: { sessionKey } }),
    );
  }
}

function renderUserQuotedReplyBubble(
  parsed: ParsedUserQuotedReply,
  isStreaming: boolean,
  markdownRenderOptions: MarkdownRenderOptions,
) {
  const quoteLabel = parsed.sender ? `引用 ${parsed.sender}` : "引用原文";
  return html`
    <div class="chat-user-quoted-reply">
      ${parsed.expandable
        ? html`
            <details class="chat-user-quote">
              <summary class="chat-user-quote__summary">
                <span class="chat-user-quote__head">
                  <span class="chat-user-quote__label">
                    <svg class="chat-user-quote__icon" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M5.5 3.5 2.5 6.5l3 3M3 6.5h6a4 4 0 0 1 4 4v2"></path>
                    </svg>
                    <span>${quoteLabel}</span>
                  </span>
                  <span class="chat-user-quote__toggle" aria-hidden="true">
                    <span class="chat-user-quote__toggle-more">展开</span>
                    <span class="chat-user-quote__toggle-less">收起</span>
                  </span>
                </span>
                <span class="chat-user-quote__preview">${parsed.previewText}</span>
              </summary>
              <div class="chat-user-quote__full">
                ${renderMarkdownText(parsed.quoteMarkdown, false, markdownRenderOptions)}
              </div>
            </details>
          `
        : html`
            <div class="chat-user-quote chat-user-quote--compact">
              <div class="chat-user-quote__head">
                <span class="chat-user-quote__label">
                  <svg class="chat-user-quote__icon" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M5.5 3.5 2.5 6.5l3 3M3 6.5h6a4 4 0 0 1 4 4v2"></path>
                  </svg>
                  <span>${quoteLabel}</span>
                </span>
              </div>
              <div class="chat-user-quote__preview">${parsed.previewText}</div>
            </div>
          `}
      ${renderMarkdownText(parsed.body, isStreaming, markdownRenderOptions)}
    </div>
  `;
}

function renderAskAnswerBubble(parsed: ParsedAskAnswer) {
  const kicker = parsed.metre ? "回复提问" : "回复碧琪的提问";
  const dirSource = parsed.note || parsed.choices.join(" ");
  return html`
    <div class="chat-text chat-ask-reply" dir="${detectTextDirection(dirSource)}">
      <div class="chat-ask-reply__kicker" title=${parsed.question || kicker}>
        <svg class="chat-ask-reply__icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M5.5 3.5 2.5 6.5l3 3M3 6.5h6a4 4 0 0 1 4 4v2"></path>
        </svg>
        <span>${kicker}</span>
      </div>
      ${parsed.choices.length
        ? html`<div class="chat-ask-reply__choices" role="list" aria-label="已选回复选项">
            ${parsed.choices.map(
              (choice) => html`
                <span class="chat-ask-reply__choice" role="listitem">
                  <svg class="chat-ask-reply__check" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="m3.5 8.5 3 3 6-6.5"></path>
                  </svg>
                  <span>${choice}</span>
                </span>
              `,
            )}
          </div>`
        : nothing}
      ${parsed.note ? html`<div class="chat-ask-reply__note">${parsed.note}</div>` : nothing}
    </div>
  `;
}

function renderMarkdownText(
  markdown: string,
  isStreaming: boolean,
  markdownRenderOptions?: MarkdownRenderOptions,
) {
  if (isStreaming) {
    return renderStreamingText(markdown, markdownRenderOptions);
  }
  return html`
    <div class="chat-text" dir="${detectTextDirection(markdown)}">
      ${unsafeHTML(toSanitizedMarkdownHtml(markdown, markdownRenderOptions))}
    </div>
  `;
}
