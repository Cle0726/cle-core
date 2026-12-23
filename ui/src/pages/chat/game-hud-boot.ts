/**
 * K6: native boot for the study-game client, camp (today view) and HUD,
 * replacing `ui/injections/laolao-game-hud.js` (+ `.css`).
 *
 * The client itself is the K6-22a port in `lib/study-game/hud.ts`; this file
 * only wires it to the page:
 *
 * - Published under the injection's existing name `window.__pinkieGame` as a
 *   lazy, write-ignoring accessor (as game-stage-boot.ts) — no new global name.
 *   The bridge carries exactly the keys the injection published (the live
 *   `cache` getter included), frozen. cle-core's module runs before the
 *   deferred legacy scripts, so the injection's first-line
 *   `if (window.__pinkieGame) return` guard makes it step aside. If something
 *   already owns the name, this stays inert.
 * - Nothing is created until something reads the bridge or the study desk
 *   appears. The camp replaces the desk's `today` view with the injection's own
 *   retry (every 120 ms, give up after 20 s); no DOM observer. On a bare
 *   cle-core page (no desk) the client is never built.
 * - Every collaborator the injection read off `window` at call time is still
 *   read live at call time: `__pinkieStudyDesk`, `__pinkieGameFx`,
 *   `__pinkieGameSig`, `__pinkieFormStage`, `__pinkieLoadout`,
 *   `__pinkieGamePractice`, `__pinkieStudyDeskLesson`, `__pinkieDrill`,
 *   `__pinkieDeskHandbook` and `__pinkieAsset`. None is written.
 * - Art is resolved against the origin root, as the injection's
 *   `/laolao-game-hud.js` script URL did (`/study-game/…`).
 * - `pinkie:game-ready` is dispatched once the client exists, as the injection
 *   did when it loaded.
 */
import { nativeGameHost } from "../../lib/study-desk/game-host.ts";
import { createStudyGameHud } from "../../lib/study-game/hud.ts";
import type {
  StudyGameClient,
  StudyGameDeskBridge,
  StudyGameDrillBridge,
  StudyGameFormStageApi,
  StudyGameFxEngine,
  StudyGameHandbookBridge,
  StudyGameHudOptions,
  StudyGameLessonBridge,
  StudyGameLoadoutBridge,
  StudyGamePracticeBridge,
  StudyGameSigEngine,
} from "../../lib/study-game/types.ts";

const BRIDGE = "__pinkieGame";
const READY = "pinkie:game-ready";
const ASSET = "__pinkieAsset";
export const GAME_HUD_RETRY_MS = 120;
export const GAME_HUD_RETRY_LIMIT_MS = 20_000;

/** The keys `laolao-game-hud.js` published on `window.__pinkieGame`, in its order. */
export const GAME_HUD_BRIDGE_KEYS = [
  "backTarget",
  "backLabel",
  "goBack",
  "avatarArt",
  "markSeen",
  "call",
  "state",
  "refresh",
  "forms",
  "formOf",
  "equippedForm",
  "manifest",
  "art",
  "portrait",
  "ultArt",
  "iconArt",
  "fxForm",
  "ambient",
  "bonusText",
  "play",
  "pending",
  "hud",
  "glyph",
  "open",
  "startNode",
  "toast",
  "plain",
  "on",
  "cache",
  "rewardText",
  "fmt",
] as const satisfies ReadonlyArray<keyof StudyGameClient>;

export type GameHudBridge = Readonly<Pick<StudyGameClient, (typeof GAME_HUD_BRIDGE_KEYS)[number]>>;

export type GameHudTarget = {
  document?: Document;
  location?: { href: string };
  dispatchEvent?: (event: Event) => boolean;
  [key: string]: unknown;
};

export type GameHudBootOptions = {
  /** Client factory (tests). Defaults to {@link createStudyGameHud}. */
  create?: (options: StudyGameHudOptions) => StudyGameClient;
};

export interface GameHudBoot {
  /** True once the camp is registered as the desk's `today` view. */
  registered: () => boolean;
  /** The client, or null until first use. */
  client: () => StudyGameClient | null;
  /** Stops the registration retry and tears the client down (tests). */
  dispose: () => void;
}

/** Copy the published keys (getters stay getters), frozen. */
function publicBridge(client: StudyGameClient): GameHudBridge {
  const bridge = {};
  for (const key of GAME_HUD_BRIDGE_KEYS) {
    const slot = Object.getOwnPropertyDescriptor(client, key);
    if (slot) {
      Object.defineProperty(bridge, key, { ...slot, configurable: false, enumerable: true });
    }
  }
  return Object.freeze(bridge) as GameHudBridge;
}

/**
 * Publish `window.__pinkieGame` and register the camp view once the study desk
 * is there. Returns null (and changes nothing) when there is no document or the
 * name is taken.
 */
export function installGameHud(
  target: GameHudTarget = globalThis as unknown as GameHudTarget,
  options: GameHudBootOptions = {},
): GameHudBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const create = options.create ?? createStudyGameHud;
  const live = <T>(name: string): T | null => (target[name] as T | undefined) ?? null;
  const desk = () => nativeGameHost(target) ?? live<StudyGameDeskBridge>("__pinkieStudyDesk");

  let client: StudyGameClient | null = null;
  let bridge: GameHudBridge | null = null;
  const ensure = (): GameHudBridge => {
    if (bridge) {
      return bridge;
    }
    const href = target.location?.href;
    client = create({
      baseUrl: href ? new URL("/", href).href : undefined,
      document: doc,
      window: target as unknown as Window,
      getDesk: desk,
      getFx: () => live<StudyGameFxEngine>("__pinkieGameFx"),
      getSig: () => live<StudyGameSigEngine>("__pinkieGameSig"),
      getFormStage: () => live<StudyGameFormStageApi>("__pinkieFormStage"),
      // Read off `options` at call time by the client; getters keep them live like the injection.
      get loadout() {
        return live<StudyGameLoadoutBridge>("__pinkieLoadout");
      },
      get practice() {
        return live<StudyGamePracticeBridge>("__pinkieGamePractice");
      },
      get lesson() {
        return live<StudyGameLessonBridge>("__pinkieStudyDeskLesson");
      },
      get drill() {
        return live<StudyGameDrillBridge>("__pinkieDrill");
      },
      get handbook() {
        return live<StudyGameHandbookBridge>("__pinkieDeskHandbook");
      },
      get resolveAsset() {
        const resolve = target[ASSET];
        return typeof resolve === "function" ? (resolve as (path: string) => string) : undefined;
      },
    });
    bridge = publicBridge(client);
    target.dispatchEvent?.(new CustomEvent(READY));
    return bridge;
  };

  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: ensure,
    // Late `window.__pinkieGame = {...}` writes from the injection are ignored (#432).
    set: () => {},
  });

  let registered = false;
  let retry: ReturnType<typeof setInterval> | undefined;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    clearInterval(retry);
    clearTimeout(giveUp);
    retry = giveUp = undefined;
  };
  const register = (): boolean => {
    if (typeof desk()?.registerView !== "function") {
      return false;
    }
    ensure();
    registered = client?.register() ?? false;
    return registered;
  };
  if (!register()) {
    retry = setInterval(() => {
      if (register()) {
        stop();
      }
    }, GAME_HUD_RETRY_MS);
    giveUp = setTimeout(stop, GAME_HUD_RETRY_LIMIT_MS);
  }
  return {
    registered: () => registered,
    client: () => client,
    dispose: () => {
      stop();
      client?.destroy();
    },
  };
}
