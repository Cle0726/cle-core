/**
 * N16 reward wiring: adapts a Study Desk view context to the pure reward layer
 * (study-desk-views/reward.ts) and registers nothing on `window`.
 *
 * Replaces super-pinkie `ui/injections/laolao-desk-reward.js` (+ .css, whose
 * rules already live in styles/study-desk-views.css). The legacy global
 * `window.__pinkieDeskReward` is only ever READ: when an old injection already
 * owns it, this spec stays inert and renders nothing.
 */
import {
  createRewardController,
  type RewardCompleteHandle,
  type RewardController,
  type RewardMotionAdapter,
  type RewardSummary,
} from "../study-desk-views/reward.js";
import type { StudyDeskController } from "./study-desk.ts";
import type { StudyDeskViewContext, StudyDeskViewHandle, StudyDeskViewSpec } from "./types.ts";

const LEGACY_REWARD = "__pinkieDeskReward";
const RETRY_BUTTON = '.pk-done-actions button[aria-label="再试一次"]';

export interface RewardViewDeps {
  /** Where the host's globals live; `window` in production, a stub in tests. */
  target?: Record<string, unknown>;
  storage?: Pick<Storage, "getItem"> | null;
  /** Resolves a sticker name to an image URL (the host's `sticker`). */
  getStickerSrc?: (name: string) => string;
  /** Where "再背一组" goes; absent => the button stays hidden. */
  onAgain?: (ctx: StudyDeskViewContext) => void;
  /**
   * Re-submits a failed set (by the summary's `sessionId`). Absent, or no `sessionId`
   * in the summary => the failed screen carries no 「再试一次」 button.
   */
  onRetry?: (ctx: StudyDeskViewContext, sessionId: string) => Promise<boolean> | boolean;
}

export interface RewardViewSpec extends StudyDeskViewSpec {
  /** True when a legacy injection owns the reward layer right now (re-read on every access). */
  readonly inert: boolean;
  controller: () => RewardController | null;
  dispose: () => void;
}

export function readRewardSummary(ctx: StudyDeskViewContext): RewardSummary {
  const raw = (ctx.pane?.state as Record<string, unknown> | undefined)?.rewardSummary;
  return raw && typeof raw === "object" ? (raw as RewardSummary) : {};
}

export function createRewardViewSpec(deps: RewardViewDeps = {}): RewardViewSpec {
  const target = deps.target ?? (globalThis as unknown as Record<string, unknown>);
  // Re-evaluated at mount time: the legacy injection may load before or after this spec is built.
  const legacyPresent = () => Object.hasOwn(target, LEGACY_REWARD);
  let reward: RewardController | null = null;
  let motionRef: RewardMotionAdapter = {};
  const rewardOf = (): RewardController => {
    reward ??= createRewardController({
      getMotion: () => motionRef,
      getStickerSrc: deps.getStickerSrc,
      storage: deps.storage ?? null,
    });
    return reward;
  };

  return {
    title: "结算",
    get inert() {
      return legacyPresent();
    },
    controller: () => reward,
    mount(host, ctx): StudyDeskViewHandle {
      if (legacyPresent()) {
        // The legacy injection owns the reward layer: defer to it, add no listeners.
        return {};
      }
      motionRef = (ctx.motion ?? {}) as RewardMotionAdapter;
      const controller = rewardOf();
      const detach = controller.attachLifecycle();
      const summary = readRewardSummary(ctx);
      const sessionId = (summary as Record<string, unknown>).sessionId;
      const retry =
        deps.onRetry && typeof sessionId === "string" && sessionId
          ? () => deps.onRetry?.(ctx, sessionId) ?? false
          : undefined;
      let screen: RewardCompleteHandle | null = controller.completeScreen(host, summary, {
        showCommentary: false,
        onAgain: deps.onAgain ? () => deps.onAgain?.(ctx) : undefined,
        onBack: () => ctx.go("notes"),
        onRetry: retry,
      });
      if (!retry) {
        // Nothing to re-submit: drop the button instead of leaving a dead one.
        screen.screen.querySelector(RETRY_BUTTON)?.remove();
      }
      return {
        unmount: () => {
          screen?.close();
          screen = null;
          detach();
          controller.stop();
        },
        pause: () => controller.suspend(),
      };
    },
    dispose() {
      reward?.dispose();
      reward = null;
    },
  };
}

const registeredHosts = new WeakSet<StudyDeskController>();

/** Shares the main Study Desk's registry, sticker resolver and scoped request context. */
export function installStudyDeskReward(desk: StudyDeskController): void {
  if (registeredHosts.has(desk)) {
    return;
  }
  registeredHosts.add(desk);
  let storage: Storage | null = null;
  try {
    storage = typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    // The reward screen still works when persistent preferences are unavailable.
  }
  desk.registerView(
    "reward",
    createRewardViewSpec({
      storage,
      getStickerSrc: desk.sticker,
      onAgain: (ctx) => ctx.go("drill"),
      onRetry: async (ctx, sessionId) => {
        const done = await ctx.request("pinkie.learning.drill.finish", { sessionId });
        if (!done || typeof done !== "object") {
          return false;
        }
        // Let completeScreen close the failed screen before mounting the new result.
        setTimeout(() => ctx.go("reward", { ...done, sessionId }), 0);
        return true;
      },
    }),
  );
}
