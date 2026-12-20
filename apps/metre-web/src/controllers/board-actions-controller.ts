import { parseMetreBoardSnapshot } from "../transport/metre-board-client.js";

/**
 * Pure state controller for the ensemble board's header controls and
 * per-voice actions. Contains no DOM access, so it can be unit tested
 * without a browser environment.
 */

export const BOARD_CONTROL_BUTTON_IDS = [
  "board-pause",
  "board-stop-all",
  "board-resume",
  "board-refresh",
  "voice-open",
  "voice-stop",
  "voice-send",
] as const;

export type BoardControlButtonId = (typeof BOARD_CONTROL_BUTTON_IDS)[number];

export interface BoardActionsRpc {
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
}

export interface BoardStopSummary {
  readonly at: number;
  readonly stoppedThreadIds: string[];
  readonly failedThreadIds: string[];
}

export interface BoardControlResult {
  readonly changed: boolean;
  readonly control: {
    readonly paused: boolean;
    readonly pausedAt: number | null;
    readonly lastStop: BoardStopSummary | null;
  };
}

export interface VoiceTarget {
  readonly threadId: string;
  readonly external: boolean;
}

export interface BoardActionsState {
  readonly parentThreadId: string;
  readonly connected: boolean;
  readonly locked: boolean;
  readonly paused: boolean;
  readonly pausedAt: number | null;
  readonly busyAction: BoardControlButtonId | null;
  readonly inlineError: string | null;
  readonly lastStop: BoardStopSummary | null;
}

export type BoardActionsListener = (state: BoardActionsState) => void;

export const BOARD_OFFLINE_ERROR = "当前未连接网关，无法执行总谱操作";
export const BOARD_LOCKED_ERROR = "Metre 已锁定，解锁后才能执行总谱操作";
export const BOARD_BLANK_SEND_ERROR = "消息内容不能为空";

export class BoardActionsController {
  private readonly rpc: BoardActionsRpc;
  private readonly listeners = new Set<BoardActionsListener>();
  private controlSequence = 0;
  private appliedControlSequence = 0;
  private readonly pendingSends = new Set<string>();
  private state: BoardActionsState;

  constructor(rpc: BoardActionsRpc, parentThreadId: string) {
    this.rpc = rpc;
    this.state = {
      parentThreadId,
      connected: true,
      locked: false,
      paused: false,
      pausedAt: null,
      busyAction: null,
      inlineError: null,
      lastStop: null,
    };
  }

  getSnapshot(): BoardActionsState {
    return this.state;
  }

  subscribe(listener: BoardActionsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setConnected(connected: boolean): void {
    this.patch({ connected });
  }

  setLocked(locked: boolean): void {
    this.patch({ locked });
  }

  clearError(): void {
    this.patch({ inlineError: null });
  }

  async pause(): Promise<void> {
    await this.runControlAction("board-pause", "metre.board.pause");
  }

  async stopAll(): Promise<void> {
    await this.runControlAction("board-stop-all", "metre.board.stopAll");
  }

  async resume(): Promise<void> {
    await this.runControlAction("board-resume", "metre.board.resume");
  }

  async refresh(): Promise<void> {
    await this.runControlAction("board-refresh", "metre.board.snapshot");
  }

  async stopVoice(target: VoiceTarget): Promise<void> {
    if (!this.guard()) {
      return;
    }
    if (!this.beginAction("voice-stop")) {
      return;
    }
    try {
      if (target.external) {
        await this.rpc.request("agents.bridge.stop", { threadId: target.threadId });
      } else {
        await this.rpc.request("chat.abort", { sessionKey: target.threadId });
      }
      this.patch({ busyAction: null });
    } catch (error) {
      this.patch({ busyAction: null, inlineError: describeBoardError(error) });
    }
  }

  async sendToVoice(target: VoiceTarget, text: string): Promise<void> {
    if (!this.guard()) {
      return;
    }
    if (text.trim().length === 0) {
      this.patch({ inlineError: BOARD_BLANK_SEND_ERROR });
      return;
    }
    const key = JSON.stringify([target.threadId, target.external, text]);
    if (this.pendingSends.has(key)) {
      return;
    }
    this.pendingSends.add(key);
    try {
      if (!this.beginAction("voice-send")) {
        return;
      }
      if (target.external) {
        await this.rpc.request("agents.bridge.sendTurn", {
          threadId: target.threadId,
          turnId: createIdempotencyKey(),
          input: text,
        });
      } else {
        await this.rpc.request("chat.send", {
          sessionKey: target.threadId,
          message: text,
          idempotencyKey: createIdempotencyKey(),
        });
      }
      this.patch({ busyAction: null });
    } catch (error) {
      this.patch({ busyAction: null, inlineError: describeBoardError(error) });
    } finally {
      this.pendingSends.delete(key);
    }
  }

  private async runControlAction(buttonId: BoardControlButtonId, method: string): Promise<void> {
    if (!this.guard()) {
      return;
    }
    const sequence = ++this.controlSequence;
    if (!this.beginAction(buttonId)) {
      return;
    }
    try {
      const result = await this.rpc.request<{ control?: BoardControlResult["control"] }>(method, {
        parentThreadId: this.state.parentThreadId,
      });
      if (sequence < this.appliedControlSequence) {
        return;
      }
      // The gateway omits control until the first pause, stop or resume event.
      let control = result?.control;
      if (control === undefined && method === "metre.board.snapshot" && parseMetreBoardSnapshot(result)) {
        control = { paused: false, pausedAt: null, lastStop: null };
      }
      if (!control) {
        throw new Error("总谱返回的控制状态无效");
      }
      // A newer failed request must not discard an acknowledged state change.
      this.appliedControlSequence = sequence;
      this.patch({
        ...(sequence === this.controlSequence ? { busyAction: null } : {}),
        paused: control.paused,
        pausedAt: control.pausedAt,
        lastStop: control.lastStop,
      });
    } catch (error) {
      if (sequence === this.controlSequence) {
        this.patch({ busyAction: null, inlineError: describeBoardError(error) });
      }
    }
  }

  private beginAction(busyAction: BoardControlButtonId): boolean {
    this.patch({ busyAction, inlineError: null });
    // A synchronous listener can lock the board or disconnect before dispatch.
    if (this.state.connected && !this.state.locked) {
      return true;
    }
    this.patch({
      busyAction: null,
      inlineError: this.state.connected ? BOARD_LOCKED_ERROR : BOARD_OFFLINE_ERROR,
    });
    return false;
  }

  private guard(): boolean {
    if (!this.state.connected) {
      this.patch({ inlineError: BOARD_OFFLINE_ERROR });
      return false;
    }
    if (this.state.locked) {
      this.patch({ inlineError: BOARD_LOCKED_ERROR });
      return false;
    }
    return true;
  }

  private patch(partial: Partial<BoardActionsState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

function describeBoardError(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return String(error);
}

function createIdempotencyKey(): string {
  return `voice-send-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
