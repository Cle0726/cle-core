// K8-3 装配层：ComposerController 把已合入 `gh/main` 的七个纯状态/控制器模块收拢成单一
// 入口，供未来的 metre-app.ts 以一份状态快照驱动整条 Metre composer。本文件不渲染任何
// DOM、不引入 Lit，只持有纯状态并转发到各模块的纯函数/类 —— 分支逻辑继续留在各自模块里
// 单测，这里只验证“收拢时没有互相踩线”（例如切引擎清掉不再支持的 hands-off 档位、
// 运行态切换清空双 Esc 的计时窗口）。
//
// 收拢的模块（均已在 gh/main 落地，路径见下）：
//   - 入队/排队：state/composer-queue-store.ts
//   - 附件校验：state/attachment-state.ts（渲染层见 components/attachments/）
//   - 斜杠指令：components/assist/slash-menu-state.ts
//   - 引用回复：components/assist/quote-reply-store.ts
//   - 引擎菜单：components/engine-menu/engine-menu-state.ts + engine-menu-controller.ts
//   - 节拍档位（Andante ∨，#839）：components/composer/composer-tempo.ts
//   - 发送/停止/双 Esc（Baton/Virtuoso）：components/composer/composer-controls.ts
//
// 原计划里 tempo/controls 两块要等 #263 合入后再接线；#263 已合入 gh/main，故本次直接完
// 整接入，不再留空钩子。

import {
  canSteerQueueItem as canSteerQueueItemPure,
  clipQueueText,
  editQueueItem as editQueueItemPure,
  queueItemTag,
  queueItemText,
  removeFromQueue,
  reorderQueue,
  visibleQueueItems,
  type ComposerQueueItem,
} from "../state/composer-queue-store.js";
import {
  addAttachments as addAttachmentsPure,
  clearAttachments as clearAttachmentsPure,
  removeAttachment as removeAttachmentPure,
  INITIAL_ATTACHMENT_MODEL,
  type AttachmentAddResult,
  type AttachmentFile,
  type AttachmentModel,
} from "../state/attachment-state.js";
import {
  CLOSED_SLASH_MENU_STATE,
  closeSlashMenu as closeSlashMenuPure,
  filterSlashCommands as filterSlashCommandsPure,
  moveSlashMenuHighlight as moveSlashMenuHighlightPure,
  openSlashMenu as openSlashMenuPure,
  resolveHighlightedSlashCommand as resolveHighlightedSlashCommandPure,
  setSlashMenuQuery as setSlashMenuQueryPure,
  type SlashCommand,
  type SlashMenuMoveDirection,
  type SlashMenuState,
} from "../components/assist/slash-menu-state.js";
import {
  clearQuotedReply as clearQuotedReplyPure,
  consumeQuotedReplyForSubmit as consumeQuotedReplyForSubmitPure,
  hasQuotedReply as hasQuotedReplyPure,
  setQuotedReply as setQuotedReplyPure,
  NO_QUOTED_REPLY,
  type QuoteReplyState,
  type QuotedMessage,
} from "../components/assist/quote-reply-store.js";
import {
  createEngineMenuState,
  describeUnavailable,
  isEngineRunning,
  selectEngine as selectEnginePure,
  selectModel as selectModelPure,
  type EngineDescriptor,
  type EngineMenuState,
} from "../components/engine-menu/engine-menu-state.js";
import {
  EngineMenuController,
  type EngineMenuAnchor,
} from "../components/engine-menu/engine-menu-controller.js";
import type { FocusManager } from "../a11y/focus-manager.js";
import {
  stepTempoTier as stepTempoTierPure,
  tempoTierAtEdge,
  tempoValueText as tempoValueTextPure,
  type TempoTier,
} from "../components/composer/composer-tempo.js";
import {
  clampHandsOffMode,
  composerEscAction,
  composerSubmitAction,
  isSendableKeydown as isSendableKeydownPure,
  nextEscArmedAt,
  supportedHandsOffModes as supportedHandsOffModesPure,
  type ComposerRunState,
  type EscAction,
  type EscState,
  type HandsOffMode,
  type SendKeyEvent,
  type SubmitAction,
} from "../components/composer/composer-controls.js";

export interface ComposerControllerOptions {
  readonly focusManager: FocusManager;
  readonly engines: readonly EngineDescriptor[];
  /** Called whenever the engine menu closes, whether via closeEngineMenu() or an external dismissal. */
  readonly onEngineMenuClose?: () => void;
  readonly initialTempoTier?: TempoTier;
  readonly initialHandsOffMode?: HandsOffMode;
}

export interface ComposerSnapshot {
  readonly queueItems: readonly ComposerQueueItem[];
  readonly attachments: AttachmentModel;
  readonly slashMenu: SlashMenuState;
  readonly quotedReply: QuoteReplyState;
  readonly engineMenu: EngineMenuState;
  readonly engineMenuOpen: boolean;
  readonly tempoTier: TempoTier;
  readonly handsOffMode: HandsOffMode;
  readonly runState: ComposerRunState;
  readonly escArmedAt: number | null;
}

/**
 * Unifies the seven already-merged K8-3 composer state/control modules behind
 * a single mutable controller so a future Lit host can drive the whole
 * composer surface from one `snapshot()` instead of juggling seven pieces of
 * state by hand. Every mutating method here is a thin pass-through to the
 * underlying pure function/class; this file's own tests cover only the
 * hand-off *between* modules (e.g. an engine switch clamping an
 * now-unsupported hands-off mode, or a run-state change resetting the
 * double-Esc arm window), not the branching those modules already cover.
 */
export class ComposerController {
  private readonly focusManager: FocusManager;
  private readonly engineMenuController: EngineMenuController;

  private queue: readonly ComposerQueueItem[] = [];
  private activeSessionKey: string | null = null;
  private attachmentModel: AttachmentModel = INITIAL_ATTACHMENT_MODEL;
  private slashMenu: SlashMenuState = CLOSED_SLASH_MENU_STATE;
  private quotedReply: QuoteReplyState = NO_QUOTED_REPLY;
  private engineMenu: EngineMenuState;
  private tempoTier: TempoTier;
  private handsOffMode: HandsOffMode;
  private runState: ComposerRunState = "idle";
  private escArmedAt: number | null = null;

  constructor(options: ComposerControllerOptions) {
    this.focusManager = options.focusManager;
    this.engineMenu = createEngineMenuState(options.engines);
    this.tempoTier = options.initialTempoTier ?? "off";
    this.handsOffMode = options.initialHandsOffMode ?? "baton";
    this.engineMenuController = new EngineMenuController({
      focusManager: this.focusManager,
      onClose: () => options.onEngineMenuClose?.(),
    });
  }

  snapshot(): ComposerSnapshot {
    return {
      queueItems: visibleQueueItems(this.queue, this.activeSessionKey),
      attachments: this.attachmentModel,
      slashMenu: this.slashMenu,
      quotedReply: this.quotedReply,
      engineMenu: this.engineMenu,
      engineMenuOpen: this.engineMenuController.isOpen,
      tempoTier: this.tempoTier,
      handsOffMode: this.handsOffMode,
      runState: this.runState,
      escArmedAt: this.escArmedAt,
    };
  }

  // ---- 队列 ----

  setActiveSessionKey(key: string | null): void {
    this.activeSessionKey = key;
  }

  setQueueItems(items: readonly ComposerQueueItem[]): void {
    this.queue = items;
  }

  reorderQueueItem(id: string, direction: "up" | "down"): boolean {
    const next = reorderQueue(this.queue, id, direction);
    if (next === null) {
      return false;
    }
    this.queue = next;
    return true;
  }

  removeQueueItem(id: string): boolean {
    const next = removeFromQueue(this.queue, id);
    if (next === this.queue) {
      return false;
    }
    this.queue = next;
    return true;
  }

  /** Pops `id` back into the composer draft. Returns the draft text, or null if `id` is absent. */
  editQueueItem(id: string): string | null {
    const result = editQueueItemPure(this.queue, id);
    if (result === null) {
      return null;
    }
    this.queue = result.items;
    return result.draftText;
  }

  canSteerQueueItem(id: string): boolean {
    const item = this.queue.find((entry) => entry.id === id);
    return item !== undefined && canSteerQueueItemPure(item);
  }

  /**
   * 按当前会话队首顺序逐条调用注入的 `send`（通常是 bridge.sendTurn 的封装）。
   * 一条送达（resolve）才出队；任一条 reject 即停止，失败项标记 sendState="failed"
   * 并留在队首，其余队列原样保留。返回已送达的条数。
   */
  async drainQueue(send: (item: ComposerQueueItem) => Promise<unknown>): Promise<number> {
    let delivered = 0;
    for (;;) {
      const head = visibleQueueItems(this.queue, this.activeSessionKey).find(
        (item) => item.kind !== "steered",
      );
      if (head === undefined) {
        return delivered;
      }
      try {
        await send(head);
      } catch {
        this.queue = this.queue.map((item) =>
          item.id === head.id ? { ...item, sendState: "failed" as const } : item,
        );
        return delivered;
      }
      this.queue = removeFromQueue(this.queue, head.id);
      delivered += 1;
    }
  }

  queueItemDisplay(item: ComposerQueueItem, clipLimit: number): { text: string; tag: string } {
    return { text: clipQueueText(queueItemText(item), clipLimit), tag: queueItemTag(item) };
  }

  // ---- 附件 ----

  addAttachments(files: readonly AttachmentFile[]): AttachmentAddResult {
    const result = addAttachmentsPure(this.attachmentModel, files);
    this.attachmentModel = result.model;
    return result;
  }

  removeAttachment(id: string): boolean {
    const next = removeAttachmentPure(this.attachmentModel, id);
    if (next === this.attachmentModel) {
      return false;
    }
    this.attachmentModel = next;
    return true;
  }

  clearAttachments(): void {
    this.attachmentModel = clearAttachmentsPure(this.attachmentModel);
  }

  // ---- 斜杠指令 ----

  openSlashMenu(): void {
    this.slashMenu = openSlashMenuPure();
  }

  closeSlashMenu(): void {
    this.slashMenu = closeSlashMenuPure();
  }

  setSlashMenuQuery(query: string): void {
    this.slashMenu = setSlashMenuQueryPure(this.slashMenu, query);
  }

  moveSlashMenuHighlight(direction: SlashMenuMoveDirection, visibleCount: number): void {
    this.slashMenu = moveSlashMenuHighlightPure(this.slashMenu, direction, visibleCount);
  }

  filterSlashCommands(commands: readonly SlashCommand[]): readonly SlashCommand[] {
    return filterSlashCommandsPure(commands, this.slashMenu.query);
  }

  resolveHighlightedSlashCommand(visibleCommands: readonly SlashCommand[]): SlashCommand | null {
    return resolveHighlightedSlashCommandPure(this.slashMenu, visibleCommands);
  }

  // ---- 引用回复 ----

  setQuotedReply(message: QuotedMessage): void {
    this.quotedReply = setQuotedReplyPure(message);
  }

  clearQuotedReply(): void {
    this.quotedReply = clearQuotedReplyPure();
  }

  hasQuotedReply(): boolean {
    return hasQuotedReplyPure(this.quotedReply);
  }

  /** Consumes the pending quote for a submit, clearing the pill as a side effect. */
  consumeQuotedReplyForSubmit(): QuotedMessage | null {
    const { quoted, next } = consumeQuotedReplyForSubmitPure(this.quotedReply);
    this.quotedReply = next;
    return quoted;
  }

  // ---- 引擎菜单 ----

  openEngineMenu(anchor: EngineMenuAnchor): void {
    this.engineMenuController.open(anchor);
  }

  closeEngineMenu(): boolean {
    return this.engineMenuController.close();
  }

  rebindEngineMenuAnchor(anchor: EngineMenuAnchor): void {
    this.engineMenuController.rebindAnchor(anchor);
  }

  isEngineMenuOpen(): boolean {
    return this.engineMenuController.isOpen;
  }

  /**
   * Selects an engine, carrying the hands-off mode over to that engine's
   * closest supported tier (e.g. switching into an engine that has no
   * "virtuoso" tier clamps a current "virtuoso" selection down to "baton"
   * rather than leaving the chip in an unsupported state).
   */
  selectEngine(engineId: string): void {
    const next = selectEnginePure(this.engineMenu, engineId);
    if (next === this.engineMenu) {
      return;
    }
    this.engineMenu = next;
    this.handsOffMode = clampHandsOffMode(engineId, this.handsOffMode);
  }

  selectModel(modelId: string): void {
    this.engineMenu = selectModelPure(this.engineMenu, modelId);
  }

  describeSelectedEngineUnavailable(): string | null {
    const engine = this.selectedEngine();
    return engine ? describeUnavailable(engine) : null;
  }

  isSelectedEngineRunning(): boolean {
    const engine = this.selectedEngine();
    return engine ? isEngineRunning(engine) : false;
  }

  private selectedEngine(): EngineDescriptor | null {
    if (!this.engineMenu.selectedEngineId) {
      return null;
    }
    return (
      this.engineMenu.engines.find((engine) => engine.id === this.engineMenu.selectedEngineId) ??
      null
    );
  }

  // ---- 节拍档位（Andante ∨，#839） ----

  stepTempoTier(direction: "prev" | "next"): void {
    this.tempoTier = stepTempoTierPure(this.tempoTier, direction);
  }

  jumpTempoTierToEdge(edge: "home" | "end"): void {
    this.tempoTier = tempoTierAtEdge(edge);
  }

  tempoValueText(): string {
    return tempoValueTextPure(this.tempoTier);
  }

  // ---- 发送控制（Baton/Virtuoso、IME、双 Esc） ----

  /**
   * Sets the hands-off mode, clamped to what the currently selected engine
   * supports (falls back to the default tier set when no engine is selected
   * yet, since `supportedHandsOffModes` keys off an engine id and treats an
   * unknown id as unrestricted).
   */
  setHandsOffMode(mode: HandsOffMode): void {
    const engineId = this.engineMenu.selectedEngineId ?? "";
    this.handsOffMode = clampHandsOffMode(engineId, mode);
  }

  supportedHandsOffModes(): readonly HandsOffMode[] {
    return supportedHandsOffModesPure(this.engineMenu.selectedEngineId ?? "");
  }

  /** Also resets the double-Esc arm window, since it is only meaningful within one continuous idle span. */
  setRunState(runState: ComposerRunState): void {
    this.runState = runState;
    this.escArmedAt = null;
  }

  isSendableKeydown(event: SendKeyEvent): boolean {
    return isSendableKeydownPure(event);
  }

  submitAction(): SubmitAction {
    return composerSubmitAction(this.runState);
  }

  /** Applies the documented Esc state machine and stores the resulting armedAt. */
  handleEsc(now: number): EscAction {
    const state: EscState = { runState: this.runState, armedAt: this.escArmedAt };
    const action = composerEscAction(state, now);
    this.escArmedAt = nextEscArmedAt(action);
    return action;
  }
}
