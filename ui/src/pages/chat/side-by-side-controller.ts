import {
  createStartingSideBySideView,
  decideSideBySideSend,
  extractLastAssistantSideBySideText,
  extractSideBySideText,
  isSideBySideActiveView,
  isSideBySideSessionKey,
  isValidModelPair,
  sideBySideAdoptNotice,
  sideBySideErrorMessage,
  sideBySideQuestionFor,
  sideBySideStartFailureMessage,
  sideBySideStateAfterAdopt,
  sideBySideStateAfterDiscard,
  sideBySideSupportedAfterError,
  sideBySideViewFromStatus,
  SIDE_BY_SIDE_COPY,
  SIDE_BY_SIDE_MESSAGES,
  SIDE_BY_SIDE_SIDES,
  type SideBySideModelPair,
  type SideBySideSide,
  type SideBySideTexts,
  type SideBySideView,
} from "./side-by-side-helpers.ts";

type Session = {
  armed: boolean;
  pick: [string, string];
  picking: { entryId: string; pick: [string, string] } | null;
  anchorKey: string | null;
  view: SideBySideView | null;
  texts: SideBySideTexts;
  question: string;
  busy: boolean;
  epoch: number;
  statusGeneration: number;
  fetched: Partial<Record<SideBySideSide, string>>;
};
type Dependencies = {
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  changed: () => void;
  notify: (message: string) => void;
  reload: (key: string, leaf: unknown) => void | Promise<void>;
  remember?: (pair: SideBySideModelPair) => void;
};

export function createSideBySideStore() {
  return { sessions: new Map<string, Session>(), supported: true };
}

export class SideBySideController {
  constructor(
    private readonly deps: Dependencies,
    private readonly store = createSideBySideStore(),
  ) {}
  get supported(): boolean {
    return this.store.supported;
  }
  set supported(value: boolean) {
    this.store.supported = value;
  }
  get(key: string): Session {
    let state = this.store.sessions.get(key);
    if (!state) {
      state = {
        armed: false,
        pick: ["", ""],
        picking: null,
        anchorKey: null,
        view: null,
        texts: { left: "", right: "" },
        question: "",
        busy: false,
        epoch: 0,
        statusGeneration: 0,
        fetched: {},
      };
      this.store.sessions.set(key, state);
    }
    return state;
  }
  arm(key: string, pair: SideBySideModelPair): void {
    if (!key) {
      this.deps.notify(SIDE_BY_SIDE_COPY.noSession);
      return;
    }
    const state = this.get(key);
    if (isSideBySideActiveView(state.view)) {
      this.deps.notify(SIDE_BY_SIDE_MESSAGES.WAIT);
      return;
    }
    state.armed = true;
    state.pick = [pair[0], pair[1]];
    this.deps.changed();
  }
  disarm(key: string): void {
    this.get(key).armed = false;
    this.deps.changed();
  }
  dismiss(key: string): void {
    const state = this.get(key);
    state.view = null;
    state.anchorKey = null;
    this.deps.changed();
  }
  select(key: string, side: number, model: string): void {
    const state = this.get(key);
    if (side === 0 || side === 1) {
      (state.picking?.pick ?? state.pick)[side] = model;
      this.deps.changed();
    }
  }
  startEntry(key: string, entryId: string, anchorKey: string, pair: SideBySideModelPair): void {
    const state = this.get(key);
    if (isSideBySideActiveView(state.view)) {
      this.deps.notify(SIDE_BY_SIDE_MESSAGES.WAIT);
      return;
    }
    state.anchorKey = anchorKey;
    if (!isValidModelPair(pair)) {
      state.picking = { entryId, pick: [pair[0], pair[1]] };
      this.deps.changed();
      return;
    }
    state.picking = null;
    void this.start(key, pair, { entryId });
  }
  confirmEntry(key: string): void {
    const state = this.get(key);
    const picking = state.picking;
    if (!picking || !isValidModelPair(picking.pick)) {
      return;
    }
    state.picking = null;
    void this.start(key, picking.pick, { entryId: picking.entryId });
  }
  cancelEntry(key: string): void {
    const state = this.get(key);
    state.picking = null;
    state.anchorKey = null;
    this.deps.changed();
  }
  send(key: string, text: string, running: boolean, attachmentCount: number): boolean {
    const state = this.get(key);
    const decision = decideSideBySideSend({
      armed: state.armed,
      comparing: isSideBySideActiveView(state.view),
      running,
      attachmentCount,
      pick: state.pick,
      text,
    });
    if (decision.action === "toast") {
      this.deps.notify(decision.message);
      return false;
    }
    if (decision.action !== "start") {
      return false;
    }
    state.armed = false;
    state.anchorKey = null;
    void this.start(key, [...state.pick], { text: text.trim() });
    return true;
  }
  private async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const timeoutMs = method.endsWith(".status")
      ? 15_000
      : method === "chat.history"
        ? 20_000
        : 30_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: unknown;
    try {
      result = await Promise.race([
        this.deps.request(method, params),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("请求超时")), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (result && typeof result === "object" && "ok" in result && result.ok === false) {
      throw new Error(String((result as { error?: unknown }).error || "Request failed"));
    }
    return result as T;
  }
  async start(
    key: string,
    pair: SideBySideModelPair,
    input: { text?: string; entryId?: string },
  ): Promise<void> {
    const state = this.get(key);
    if (!key) {
      this.deps.notify(SIDE_BY_SIDE_COPY.noSession);
      return;
    }
    if (isSideBySideActiveView(state.view)) {
      this.deps.notify(SIDE_BY_SIDE_MESSAGES.WAIT);
      return;
    }
    if (!isValidModelPair(pair)) {
      this.deps.notify(SIDE_BY_SIDE_MESSAGES.PICK_TWO);
      return;
    }
    const epoch = ++state.epoch;
    state.question = sideBySideQuestionFor(input.entryId, input.text);
    state.texts = { left: "", right: "" };
    state.fetched = {};
    state.view = createStartingSideBySideView(pair);
    this.deps.changed();
    try {
      const view = await this.request("pinkie.chat.sideBySide", {
        key,
        models: [...pair],
        ...(input.entryId ? { entryId: input.entryId } : { text: input.text }),
      });
      if (state.epoch !== epoch) {
        return;
      }
      if (state.view?.phase === "starting") {
        state.view = view as SideBySideView;
      }
      this.deps.remember?.(pair);
    } catch (error) {
      if (state.epoch !== epoch) {
        return;
      }
      state.view = null;
      state.anchorKey = null;
      this.supported = sideBySideSupportedAfterError(this.supported, error);
      this.deps.notify(sideBySideStartFailureMessage(error));
    } finally {
      this.deps.changed();
    }
  }
  async refresh(key: string): Promise<void> {
    if (!this.supported) {
      return;
    }
    const state = this.get(key),
      epoch = state.epoch;
    const generation = ++state.statusGeneration;
    try {
      const view = await this.request("pinkie.chat.sideBySide.status", { key });
      if (
        state.epoch !== epoch ||
        state.statusGeneration !== generation ||
        state.view?.phase === "starting"
      ) {
        return;
      }
      state.view = sideBySideViewFromStatus(view as SideBySideView);
      this.deps.changed();
      if (isSideBySideActiveView(state.view)) {
        await Promise.all(SIDE_BY_SIDE_SIDES.map((side) => this.fill(key, side)));
      }
    } catch (error) {
      if (state.epoch !== epoch || state.statusGeneration !== generation) {
        return;
      }
      const nextSupported = sideBySideSupportedAfterError(this.supported, error);
      if (nextSupported !== this.supported) {
        this.supported = nextSupported;
        this.deps.changed();
      }
    }
  }
  private async fill(key: string, side: SideBySideSide): Promise<void> {
    const state = this.get(key),
      info = state.view?.sides?.[side];
    if (!info?.key || info.status === "running" || state.fetched[side] === info.key) {
      return;
    }
    const sideKey = info.key,
      epoch = state.epoch;
    state.fetched[side] = sideKey;
    try {
      const history = await this.request<{ messages?: unknown[] }>("chat.history", {
        sessionKey: sideKey,
        limit: 6,
      });
      const text = extractLastAssistantSideBySideText(history?.messages);
      if (text && state.epoch === epoch && state.view?.sides?.[side]?.key === sideKey) {
        state.texts[side] = text;
        this.deps.changed();
      }
    } catch {
      if (state.epoch === epoch && state.fetched[side] === sideKey) {
        delete state.fetched[side];
      }
    }
  }
  onChatEvent(payload: { sessionKey?: string; state?: string; message?: unknown }): void {
    if (!isSideBySideSessionKey(payload.sessionKey)) {
      return;
    }
    for (const [key, state] of this.store.sessions) {
      const side = SIDE_BY_SIDE_SIDES.find(
        (name) => state.view?.sides?.[name]?.key === payload.sessionKey,
      );
      if (!side) {
        continue;
      }
      const text = extractSideBySideText(payload.message);
      if (text) {
        state.texts[side] = text;
      }
      if (payload.state === "delta") {
        this.deps.changed();
      } else {
        void this.refresh(key);
      }
    }
  }
  private async act(
    key: string,
    method: string,
    params: Record<string, unknown>,
    after: (
      result: { modelSaved?: boolean; leaf?: unknown },
      state: Session,
    ) => void | Promise<void>,
  ): Promise<void> {
    const state = this.get(key);
    if (state.busy) {
      return;
    }
    state.busy = true;
    state.epoch++;
    this.deps.changed();
    try {
      const result = await this.request<{ modelSaved?: boolean; leaf?: unknown }>(method, {
        key,
        ...params,
      });
      state.epoch++;
      await after(result, state);
    } catch (error) {
      this.deps.notify(sideBySideErrorMessage(error));
    } finally {
      state.busy = false;
      this.deps.changed();
    }
  }
  abort(key: string, side?: SideBySideSide): Promise<void> {
    return this.act(key, "pinkie.chat.sideBySide.abort", side ? { side } : {}, () =>
      this.refresh(key),
    );
  }
  adopt(key: string, side: SideBySideSide): Promise<void> {
    return this.act(key, "pinkie.chat.sideBySide.adopt", { side }, async (result, state) => {
      Object.assign(state, sideBySideStateAfterAdopt());
      state.anchorKey = null;
      const notice = sideBySideAdoptNotice(result);
      if (notice) {
        this.deps.notify(notice);
      }
      await this.deps.reload(key, result?.leaf);
    });
  }
  discard(key: string): Promise<void> {
    return this.act(key, "pinkie.chat.sideBySide.discard", {}, (_result, state) => {
      Object.assign(state, sideBySideStateAfterDiscard());
      state.anchorKey = null;
    });
  }
}
