import {
  createStartingSideBySideView,
  extractLastAssistantSideBySideText,
  extractSideBySideText,
  isSideBySideActiveView,
  isSideBySideMethodMissing,
  isSideBySideSessionKey,
  isValidModelPair,
  sideBySideAdoptNotice,
  sideBySideQuestionFor,
  sideBySideStartFailureMessage,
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
  view: SideBySideView | null;
  texts: SideBySideTexts;
  question: string;
  busy: boolean;
  epoch: number;
  fetched: Partial<Record<SideBySideSide, string>>;
};
type Dependencies = {
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  changed: () => void;
  notify: (message: string) => void;
  reload: (key: string, leaf: unknown) => void | Promise<void>;
};

export class SideBySideController {
  private readonly sessions = new Map<string, Session>();
  supported = true;
  constructor(private readonly deps: Dependencies) {}
  get(key: string): Session {
    let state = this.sessions.get(key);
    if (!state) {
      state = {
        view: null,
        texts: { left: "", right: "" },
        question: "",
        busy: false,
        epoch: 0,
        fetched: {},
      };
      this.sessions.set(key, state);
    }
    return state;
  }
  private async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const result = await this.deps.request(method, params);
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
    state.epoch++;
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
      if (state.view?.phase === "starting") {
        state.view = view as SideBySideView;
      }
    } catch (error) {
      state.view = null;
      if (isSideBySideMethodMissing(error)) {
        this.supported = false;
      }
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
    try {
      const view = await this.request("pinkie.chat.sideBySide.status", { key });
      if (state.epoch !== epoch || state.view?.phase === "starting") {
        return;
      }
      state.view = sideBySideViewFromStatus(view as SideBySideView);
      this.deps.changed();
      if (isSideBySideActiveView(state.view)) {
        await Promise.all(SIDE_BY_SIDE_SIDES.map((side) => this.fill(key, side)));
      }
    } catch (error) {
      if (isSideBySideMethodMissing(error)) {
        this.supported = false;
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
      delete state.fetched[side];
    }
  }
  onChatEvent(payload: { sessionKey?: string; state?: string; message?: unknown }): void {
    if (!isSideBySideSessionKey(payload.sessionKey)) {
      return;
    }
    for (const [key, state] of this.sessions) {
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
      this.deps.notify(String((error as Error)?.message || error));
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
      state.view = null;
      state.texts = { left: "", right: "" };
      const notice = sideBySideAdoptNotice(result);
      if (notice) {
        this.deps.notify(notice);
      }
      await this.deps.reload(key, result?.leaf);
    });
  }
  discard(key: string): Promise<void> {
    return this.act(key, "pinkie.chat.sideBySide.discard", {}, (_result, state) => {
      state.view = null;
    });
  }
}
