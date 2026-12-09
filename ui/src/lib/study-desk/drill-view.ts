/**
 * N15 drill wiring: adapts a Study Desk view context to the pure drill player
 * (study-desk-views/drill.ts) and registers nothing on `window`.
 */
import {
  mountDrillView,
  type DrillBattleAdapter,
  type DrillContext,
  type DrillRoute,
} from "../study-desk-views/drill.js";
import {
  createRewardController,
  type RewardController,
  type RewardMotionAdapter,
} from "../study-desk-views/reward.js";
import type { StudyDeskViewContext, StudyDeskViewHandle, StudyDeskViewSpec } from "./types.ts";

export interface DrillViewDeps {
  /** Whether the pane that owns this view currently has focus (keyboard gating). */
  isFocused?: (ctx: StudyDeskViewContext) => boolean;
  backName?: (view?: string) => string | undefined;
  openBuiltinModel?: () => void;
  /** Optional game-layer battle adapter; absent => the player runs without it. */
  battle?: () => DrillBattleAdapter | null | undefined;
  storage?: Pick<Storage, "getItem"> | null;
  speechSynthesis?: SpeechSynthesis | null;
  /** Sticker name -> image URL (the host's `sticker()`); absent => no sticker is painted. */
  getStickerSrc?: (name: string) => string;
}

export interface DrillViewSpec extends StudyDeskViewSpec {
  keydown: (event: KeyboardEvent, ctx: StudyDeskViewContext) => void;
  dispose: () => void;
}

export function createDrillViewSpec(deps: DrillViewDeps = {}): DrillViewSpec {
  let reward: RewardController | null = null;
  let motionRef: RewardMotionAdapter = {};
  const rewardOf = (): RewardController => {
    reward ??= createRewardController({
      getMotion: () => motionRef,
      storage: deps.storage ?? null,
      getStickerSrc: deps.getStickerSrc,
    });
    return reward;
  };

  return {
    title: "背一背",
    mount(host, ctx): StudyDeskViewHandle {
      const motion = (ctx.motion ?? {}) as RewardMotionAdapter;
      motionRef = motion;
      const drillCtx: DrillContext = {
        reward: rewardOf(),
        motion,
        local: () => (ctx.pane?.state ?? ctx.local?.() ?? {}) as Record<string, unknown>,
        desk: {
          isFocused: () => deps.isFocused?.(ctx) ?? true,
          backName: (dest) => deps.backName?.(dest),
          openBuiltinModel: deps.openBuiltinModel,
        },
        battle: deps.battle?.() ?? null,
        request: (method, params, timeout) =>
          ctx.request(method, params ?? {}, timeout) as Promise<never>,
        go: (view, opts) => ctx.go(view, opts),
        initialRoute: undefined as DrillRoute | undefined,
        speechSynthesis: deps.speechSynthesis,
      };
      const handle = mountDrillView(host, drillCtx);
      return {
        unmount: () => handle.unmount(),
        pause: () => handle.pause(),
        resume: () => handle.resume(),
        keydown: (e) => handle.keydown(e),
      };
    },
    keydown() {},
    dispose() {
      reward?.dispose();
      reward = null;
    },
  };
}
